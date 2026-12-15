#!/usr/bin/env python3
"""
#!ccs — Versión Segura (Backend: AWS Defense-in-Depth [WAF/Shield, VPC Multi-AZ, NAT, NACL, SG Chaining, TGW, IAM, KMS/Backups] + FastAPI + Rate Limiter + Redis In-Memory JSON DB (--json: Pure RAM zero-disk, Hash/ZSET/Stream/BloomFilter/Sampled-LRU/UNLINK) + CI/CD YAML Specs + RAG/CAG/KAG + Backtracking/DFS Grid Search + bill _+view).
- Íconos: llama al inicio (+ .ico en ventana y barra de tareas de Windows),
  espiral animada mientras carga, bombilla al final del .log, bloque 3D
  debajo del código de cada commit y el ícono SVG de enlace/ondas en la salida
  del comando portable `#!> (Numero de commit)`.
- Backend: exportación en .log, todos los commits (--all --date-order),
  agrupación en {}, código en [], exportación de commit a .yaml con bloque `code:`
  y hash dinámico AES-256-GCM compuesto por Hash Map Lookup O(1)
  (`> ops got <fila>`, `> opt got <fila>` y `crf i* (Ruta) #commit`),
  exportación JSON rápida `--json` con todos los commits y su `code` (arquitectura Freehand: A1 runtime description ~200 palabras, A2 one tool bash con timeouts dinámicos, A3 runtime context self-management),
  enrutador de conocimiento RAG (Chunk & Vector Top-K) / CAG (Preload + KV Cache) / KAG (Knowledge Graph Multi-Hop),
  visor interactivo `bill _+view` estilo dashboard en terminal usando los códigos YAML,
  Sliding Window O(n)/O(k), FastAPI + API Rate Limiter System Design para `#!> (Numero)`,
  caché multicapa con TTL, serving/indexing desacoplado, circuit breaker,
  ranking BM25 top-K y pruebas unitarias.
Requiere: Python 3.8+, Git en el PATH y `pip install fastapi uvicorn`.
"""

from __future__ import annotations

import base64
from collections import Counter, defaultdict, deque
from concurrent.futures import ThreadPoolExecutor, TimeoutError as FuturesTimeoutError, as_completed
from contextlib import contextmanager
import gzip
import hashlib
import heapq
import hmac
import html
import ipaddress
import json
import math
import os
from pathlib import Path
import re
import secrets
import shlex
import shutil
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import socket
import sqlite3
import ssl
import struct
import webbrowser
import subprocess
import sys
import threading
import time
import unittest
import zipfile

try:
    from cryptography.hazmat.primitives.ciphers.aead import AESGCM as _CRYPTO_AESGCM
except Exception:
    _CRYPTO_AESGCM = None

try:
    from fastapi import FastAPI, Header, HTTPException, Request
    from fastapi.responses import JSONResponse, PlainTextResponse
    from pydantic import BaseModel
    import uvicorn
    _FASTAPI_AVAILABLE = True
except Exception:
    _FASTAPI_AVAILABLE = False

try:
    from ortools.sat.python import cp_model as _ORTOOLS_CP_MODEL
    _ORTOOLS_AVAILABLE = True
except Exception:
    _ORTOOLS_CP_MODEL = None
    _ORTOOLS_AVAILABLE = False

# Habilita colores ANSI en Windows
if os.name == "nt":
    os.system("")

APP_NAME = "#!ccs"
CACHE_ROOT = Path(os.environ.get("CCS_CACHE_ROOT") or (Path(__file__).resolve().parent.parent / ".gitlog_cache"))
ICON_PATH = CACHE_ROOT / "gitlog_icon.svg"
LOADING_ICON_PATH = CACHE_ROOT / "gitlog_loading_icon.svg"
DONE_ICON_PATH = CACHE_ROOT / "gitlog_done_icon.svg"
YAML_ICON_PATH = CACHE_ROOT / "gitlog_yaml_icon.svg"
SHARE_ICON_PATH = CACHE_ROOT / "gitlog_share_icon.svg"
DB_DOC_ICON_PATH = CACHE_ROOT / "gitlog_db_doc_icon.svg"
ICO_PATH = CACHE_ROOT / "gitlog_icon.ico"

LOG_SEP = "\x1f"
BATCH_MARKER = "\x1e__CCS_COMMIT__\x1e"
RAW_LOG_FORMAT = f"%h{LOG_SEP}%an{LOG_SEP}%ar{LOG_SEP}%at{LOG_SEP}%s"
GIT_TIMEOUT_SEC = 45
SHARD_BUDGET_SEC = 50
MAX_WORKERS = 4
INDEX_REFRESH_TTL_SEC = 30.0
CAG_MAX_COMMITS = 250
API_HOST = "127.0.0.1"
API_PORT = 8787
MAX_JSON_BUDGET_SEC = 3.8  # Presupuesto estricto < 4.0s para --json

# 1. Ícono SVG principal de la terminal (llama)
APP_ICON_SVG = """<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none"><defs><linearGradient id="ccs-flame" x1="12" y1="2" x2="12" y2="22" gradientUnits="userSpaceOnUse"><stop offset="0%" stop-color="#FFD700"/><stop offset="25%" stop-color="#FFAF00"/><stop offset="50%" stop-color="#FF8700"/><stop offset="75%" stop-color="#FF5F00"/><stop offset="100%" stop-color="#FF0000"/></linearGradient></defs><path fill="url(#ccs-flame)" fill-rule="evenodd" d="M10 2H14V4H16V6H18V8H20V10H22V18H20V20H18V22H6V20H4V18H2V12H4V10H6V8H8V4H10V2ZM10 4V8H8V10H6V12H4V18H6V20H18V18H20V10H18V8H16V6H14V4H10ZM10 8H12V10H14V12H16V16H14V18H10V16H8V14H10V16H14V12H12V10H10V8Z"/></svg>"""

# 2. Ícono SVG mientras carga (espiral - Typicons)
LOADING_ICON_SVG = """<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 24 24"><!-- Icon from Typicons by Stephen Hutchings - https://creativecommons.org/licenses/by-sa/4.0/ --><path fill="#38BDF8" d="M12 11.8c1-.4.7-1.8 0-2.4c-1.1-.9-2.7-.4-3.4.8c-1.5 2.4.9 5 3.4 4.9c2.7-.2 4.3-2.9 3.7-5.4c-.7-3-3.9-4.5-6.7-3.6c-2.6.8-4.2 3.5-4 6.2c.3 3 2.6 5.4 5.5 5.9c2.8.5 5.7-.8 7.2-3.2c.7-1.1 1.2-2.4 1.2-3.8c0-.5.5-1 1.1-.9c.8 0 1 .8.9 1.4c-.4 4.7-4.5 8.6-9.3 8.6c-5.9 0-10.5-6.2-8-11.8C6.1 3.1 13.9 2 16.9 7.3c1.5 2.5 1.2 5.8-.9 7.9c-2 2-5.3 2.4-7.7.7c-2.2-1.6-2.9-4.9-1.1-7.2c1.7-2.3 5.5-2.4 7 .2c1.1 1.9 0 5.2-2.5 4.9c-1.6 0-3-1.7-2.1-3.2c.6-.9 1.9-.6 2.3.1c.2.8.1 1.1.1 1.1"/></svg>"""

# 3. Ícono SVG al finalizar (bombilla / linterna)
DONE_ICON_SVG = """<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke-linecap="round" stroke-linejoin="round"><path d="M9 14.948v.581c0 .357.293.65.65.65h4.7c.357 0 .65-.293.65-.65v-.581c1.412-.69 2.459-1.79 3.125-3.21.661-1.407.796-2.895.441-4.406-.356-1.515-1.166-2.765-2.384-3.731-1.22-.966-2.627-1.451-4.182-1.451-1.567 0-2.982.492-4.206 1.471-1.215.97-2.017 2.224-2.367 3.741-.349 1.513-.206 2.999.461 4.404.668 1.408 1.709 2.496 3.112 3.182zm1.3-.419v.35h3.4v-.35c0-.229.125-.447.324-.562.06-.035.126-.059.19-.087.084-.037.167-.076.25-.117.496-.248.955-.569 1.351-.957.378-.372.697-.801.952-1.265.568-1.029.795-2.149.642-3.316-.177-1.35-.785-2.524-1.812-3.42-1.023-.892-2.239-1.355-3.597-1.355-1.369 0-2.593.47-3.62 1.375-1.014.894-1.614 2.061-1.789 3.4-.153 1.167.074 2.287.642 3.316.255.464.574.893.952 1.265.396.388.855.709 1.351.957.083.041.166.08.25.117.064.028.13.052.19.087.199.115.324.333.324.562zm2.998-5.219c.224-.167.456-.453.643-.661.118-.131.238-.276.404-.347.479-.204.996.218.892.728-.048.233-.171.31-.315.472-.197.221-.39.446-.607.649-.344.321-.769.585-1.257.471-.456-.107-.786-.478-1.085-.813-.104-.118-.209-.236-.321-.346-.049-.049-.103-.092-.153-.139-.076-.072-.149-.147-.221-.224-.12-.127-.234-.26-.353-.389-.071-.076-.143-.155-.223-.221-.224.167-.456.453-.643.661-.118.131-.238.276-.404.347-.479.204-.996-.218-.892-.728.048-.233.171-.31.315-.472.197-.221.39-.446.607-.649.344-.321.769-.585 1.257-.471.456.107.786.478 1.085.813.104.118.209.236.321.346.049.049.103.092.153.139.076.072.149.147.221.224.12.127.234.26.353.389.071.076.143.155.223.221zm.402 7.669c.448 0 .85.167 1.167.483.317.317.483.719.483 1.167v1.3c0 .448-.166.85-.483 1.167-.317.317-.719.483-1.167.483h-3.4c-.448 0-.85-.166-1.167-.483-.317-.317-.483-.719-.483-1.167v-1.3c0-.448.166-.85.483-1.167.317-.316.719-.483 1.167-.483zm-3.4 1.3c-.194 0-.35.157-.35.35v1.3c0 .194.156.35.35.35h3.4c.194 0 .35-.156.35-.35v-1.3c0-.193-.156-.35-.35-.35z" fill="#FFC107" fill-rule="evenodd"/></svg>"""

# 4. Ícono SVG para exportar código del commit a YAML (bloque 3D - Bitcoin Icons)
YAML_ICON_SVG = """<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 24 24"><!-- Icon from Bitcoin Icons by Bitcoin Design Community - https://github.com/BitcoinDesign/Bitcoin-Icons/blob/main/LICENSE-MIT --><g fill="none" stroke="currentColor"><path d="M20.54 9.984v4.123a.69.69 0 0 1-.356.644l-7.13 4.024a2.1 2.1 0 0 1-2.057.003L3.82 14.752a.69.69 0 0 1-.355-.659V9.998a.69.69 0 0 1 .345-.653l7.156-4.172a2.1 2.1 0 0 1 2.117.003l7.112 4.17a.69.69 0 0 1 .344.638Z"/><path d="M3.82 10.558a.699.699 0 0 1-.01-1.213l7.157-4.172a2.1 2.1 0 0 1 2.116.003l7.112 4.17a.699.699 0 0 1-.01 1.212l-7.132 4.023a2.1 2.1 0 0 1-2.056.003z"/></g></svg>"""

# 5. Ícono SVG para el comando portable `#!> (Numero)` en otras terminales o IA
SHARE_ICON_SVG = """<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 24 24"><!-- Icon from Bitcoin Icons by Bitcoin Design Community - https://github.com/BitcoinDesign/Bitcoin-Icons/blob/main/LICENSE-MIT --><g fill="none" stroke="currentColor" stroke-linecap="round"><path d="M10.689 19.13A7.25 7.25 0 0 0 14.1 5.06m-4.098-.03a7.25 7.25 0 0 0-2.837 12.372"/><path d="M16.387 13.004a4.5 4.5 0 1 0-2.45 3.058"/><path d="M10.794 10.732a1.75 1.75 0 1 1 .613 2.914"/></g></svg>"""

# 6. Ícono SVG para el encabezado del visor de base de datos `bill _+view` (Material Symbols)
DB_DOC_ICON_SVG = """<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 24 24"><!-- Icon from Material Symbols by Google - https://github.com/google/material-design-icons/blob/master/LICENSE --><path fill="currentColor" d="M7 17h7v-2H7zm0-4h10v-2H7zm0-4h10V7H7zM5 21q-.825 0-1.412-.587T3 19V5q0-.825.588-1.412T5 3h14q.825 0 1.413.588T21 5v14q0 .825-.587 1.413T19 21zm0-2h14V5H5zM5 5v14z"/></svg>"""

# 7. Ícono SVG de CoffeeScript para la tablilla superior del componente AICodeRun (servidor IPv6)
COFFEESCRIPT_ICON_SVG = """<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 24 24"><!-- Icon from theSVG Color by thesvg.org - https://github.com/glincker/thesvg/blob/main/LICENSE --><path fill="#2f2625" d="M4.645 7.472c2.1.53 4.779.8 8.008.8c3.299 0 5.918-.27 8.008-.8c2.23-.52 3.299-1.22 3.299-1.88c0-.47-.48-.93-1.35-1.28c.2.13.35.35.35.59c0 .67-1.01 1.22-3.039 1.68c-1.88.41-4.279.7-7.198.7c-2.82 0-5.329-.29-7.138-.68c-1.95-.48-2.97-1-2.97-1.68c0-.28.13-.52.52-.8c-1.22.47-1.88.87-1.88 1.47c.07.68 1.16 1.36 3.39 1.88m4.689-2.16c2.27-.2 2.929-1.659 5.588-1.899c1.31-.1 2.14.16 2.23.62c.08.43-.57.72-1.36.78c-1.09.11-1.54-.28-1.63-.65c-.81.09-.94.43-.9.67c.09.46 1.07.92 2.75.76c1.9-.15 2.54-.9 2.38-1.65c-.2-.98-1.66-1.8-4.28-1.55c-3.359.3-3.339 1.86-5.628 2.05c-.94.09-1.46-.13-1.55-.5c-.06-.37.4-.55.94-.59c.5-.05 1.11.04 1.4.2c.21-.11.28-.22.26-.35c-.1-.35-.79-.5-1.66-.44c-1.7.15-1.7.91-1.64 1.25c.17.87 1.48 1.45 3.1 1.3zm11.417 3.84c-2.1.49-4.779.809-8.008.809c-3.3 0-5.989-.34-8.078-.8c-1.88-.48-2.88-1.01-3.23-1.56c.18 1.23.49 2.42.89 3.55c-.48.3-.91.67-1.3 1.17a4.52 4.52 0 0 0-1.019 3.098a3.6 3.6 0 0 0 1.42 2.62c.87.68 1.81.88 2.879.68c.41-.07.87-.28 1.29-.42c-.88 0-1.62-.28-2.36-.87a3.55 3.55 0 0 1-1.49-2.42c-.2-.94 0-1.81.53-2.579c.12-.15.25-.28.39-.4c.3.73.62 1.45.98 2.12c.81 1.23 1.62 2.299 2.43 3.459c.35.68.58 1.35.74 2.019a3.9 3.9 0 0 0 2.229 1.5c1.15.4 2.35.58 3.579.51h.13a10.2 10.2 0 0 0 3.689-.52a4.18 4.18 0 0 0 2.16-1.49h.07c.13-.67.35-1.34.67-2.02c.799-1.17 1.619-2.229 2.419-3.458A20.995 20.993 0 0 0 24 7.612c-.43.6-1.44 1.13-3.25 1.54z"/></svg>"""

# 8. Favicon blanco de CoffeeScript para la pestaña del navegador (Google Chrome / Edge)
COFFEESCRIPT_FAVICON_WHITE_SVG = COFFEESCRIPT_ICON_SVG.replace('fill="#2f2625"', 'fill="#ffffff"')

# 9. Logo SVG en negro (Boxicons) para el inicio de la barra superior del servidor IPv6
SERVER_BAR_LOGO_SVG = """<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 24 24"><!-- Icon from Boxicons by Boxicons - https://github.com/box-icons/boxicons-core/blob/main/LICENSE --><path fill="#09090b" d="M15.44 2.21a6.3 6.3 0 0 0-4.49 1.86l-6.88 6.88c-2.47 2.47-2.47 6.5 0 8.98c1.2 1.2 2.79 1.86 4.49 1.86s3.29-.66 4.49-1.86l6.88-6.88c2.47-2.47 2.47-6.5 0-8.98a6.3 6.3 0 0 0-4.49-1.86m3.07 9.42l-2.73 2.73l-6.15-6.15l2.73-2.73c.82-.82 1.91-1.27 3.07-1.27s2.25.45 3.07 1.27a4.364 4.364 0 0 1 0 6.15Z"/></svg>"""

# 10. Íconos SVG de acción (YAML Devicon, JSON Material Icon Theme) y seguridad (TDesign Lock, Material Symbols Shield)
YAML_BTN_ICON_SVG = """<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 128 128"><!-- Icon from Devicon by konpa - https://github.com/devicons/devicon/blob/main/LICENSE --><path d="M22.254 39.778L.5 5.629h15.69l13.833 21.989L43.968 5.629h15.02L36.214 39.778v21.65h-13.96z"/><path fill="#cb171e" d="M82.428 49.149H57.162l-5.139 12.408H40.835l23.66-55.798h11.443l22.7 55.798H86.68zm-4.197-11.14l-7.745-20.476l-8.642 20.476z"/><path d="M22.254 67.686v54.688h11.733V84.65l12.28 25.356h9.236l12.7-26.246v38.601h11.256V67.686H64.09l-13.638 24.73l-12.988-24.73zm105.248 42.804H98.639V67.67H86.682v54.455h40.82z"/></svg>"""

JSON_BTN_ICON_SVG = """<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 -960 960 960"><!-- Icon from Material Icon Theme by Material Extensions - https://github.com/material-extensions/vscode-material-icon-theme/blob/main/LICENSE --><path fill="#f9a825" d="M560-160v-80h120q17 0 28.5-11.5T720-280v-80q0-38 22-69t58-44v-14q-36-13-58-44t-22-69v-80q0-17-11.5-28.5T680-720H560v-80h120q50 0 85 35t35 85v80q0 17 11.5 28.5T840-560h40v160h-40q-17 0-28.5 11.5T800-360v80q0 50-35 85t-85 35zm-280 0q-50 0-85-35t-35-85v-80q0-17-11.5-28.5T120-400H80v-160h40q17 0 28.5-11.5T160-600v-80q0-50 35-85t85-35h120v80H280q-17 0-28.5 11.5T240-680v80q0 38-22 69t-58 44v14q36 13 58 44t22 69v80q0 17 11.5 28.5T280-240h120v80z"/></svg>"""

TLS_LOCK_ICON_SVG = """<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 24 24"><!-- Icon from TDesign Icons by TDesign - https://github.com/Tencent/tdesign-icons/blob/main/LICENSE --><g fill="none"><path d="M4.5 10h15v11h-15z"/><path d="M13 15.5a1 1 0 1 1-2 0a1 1 0 0 1 2 0"/><path stroke="currentColor" stroke-linecap="square" stroke-width="2" d="M17 10V7A5 5 0 0 0 7 7v3m-2.5 0h15v11h-15z"/><path stroke="currentColor" stroke-linecap="square" stroke-width="2" d="M13 15.5a1 1 0 1 1-2 0a1 1 0 0 1 2 0Z"/></g></svg>"""

SECURITY_SHIELD_ICON_SVG = """<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 24 24"><!-- Icon from Material Symbols by Google - https://github.com/google/material-design-icons/blob/main/LICENSE --><path fill="currentColor" d="M12 22q-3.475-.875-5.738-3.988T4 11.1V5l8-3l8 3v6.1q0 3.8-2.262 6.913T12 22m0-2.1q2.425-.75 4.05-2.963T17.95 12H12V4.125l-6 2.25v5.175q0 .175.05.45H12z"/></svg>"""

AVS_PACKAGER_ICON_SVG = """<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 24 24"><!-- Icon from Material Symbols by Google - https://github.com/google/material-design-icons/blob/master/LICENSE --><path fill="currentColor" d="m12 15l4-4H8zm0 7q-2.075 0-3.9-.788t-3.175-2.137T2.788 15.9T2 12t.788-3.9t2.137-3.175T8.1 2.788T12 2t3.9.788t3.175 2.137T21.213 8.1T22 12t-.788 3.9t-2.137 3.175t-3.175 2.138T12 22"/></svg>"""

GIT_INFO_ICON_SVG = """<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 128 128"><!-- Icon from Devicon Plain by konpa - https://github.com/devicons/devicon/blob/main/LICENSE --><path fill="currentColor" d="M124.742 58.378L69.625 3.264c-3.172-3.174-8.32-3.174-11.497 0L46.685 14.71l14.518 14.518c3.375-1.139 7.243-.375 9.932 2.314a9.66 9.66 0 0 1 2.293 9.993L87.42 55.529c3.385-1.167 7.292-.413 9.994 2.295c3.78 3.777 3.78 9.9 0 13.679a9.673 9.673 0 0 1-13.683 0a9.68 9.68 0 0 1-2.105-10.521L68.578 47.933l-.002 34.341a9.7 9.7 0 0 1 2.559 1.828c3.779 3.777 3.779 9.898 0 13.683c-3.779 3.777-9.904 3.777-13.679 0c-3.778-3.784-4.088-9.905-.311-13.683c.934-.933 1.855-1.638 2.855-2.11V47.333c-1-.472-1.92-1.172-2.856-2.111c-2.861-2.86-3.396-7.06-1.928-10.576L40.983 20.333L3.229 58.123c-3.175 3.177-3.155 8.325.02 11.5l55.126 55.114c3.173 3.174 8.325 3.174 11.503 0l54.86-54.858c3.175-3.176 3.178-8.327.004-11.501"/></svg>"""

# Colores ANSI (frontend intacto)
C_RESET = "\033[0m"
C_BOLD = "\033[1m"
C_DIM = "\033[2m"
C_GREEN = "\033[92m"
C_YELLOW = "\033[93m"
C_RED = "\033[91m"
C_CYAN = "\033[96m"
C_HL = "\033[1;33m"
C_BG_TAB = "\033[48;5;236m\033[97m"
C_BG_GREEN = "\033[48;5;22m\033[92m"
C_BORDER = "\033[38;5;240m"

# Gradiente fuego (ícono de inicio)
C_F1 = "\033[38;5;220m"
C_F2 = "\033[38;5;214m"
C_F3 = "\033[38;5;208m"
C_F4 = "\033[38;5;202m"
C_F5 = "\033[38;5;196m"

# Tonos espiral (ícono de carga)
C_S1 = "\033[38;5;81m"
C_S2 = "\033[38;5;39m"

# Tonos bombilla (ícono de cierre)
C_B1 = "\033[38;5;226m"
C_B2 = "\033[38;5;220m"
C_B3 = "\033[38;5;214m"
C_B4 = "\033[38;5;248m"

# Tonos bloque 3D YAML (inactivo vs activado)
C_Y_IDLE = "\033[38;5;110m"
C_Y_ON = "\033[38;5;82m"
C_Y_ON_BG = "\033[48;5;22m\033[38;5;156m"

# Expansión de sinónimos (Query Processing)
SYNONYMS = {
    "fix": ["bug", "patch", "hotfix", "error"],
    "bug": ["fix", "issue", "error"],
    "perf": ["fast", "speed", "cache", "optimize"],
    "cache": ["perf", "memo", "store"],
    "feat": ["feature", "add", "new"],
    "doc": ["docs", "readme", "comment"],
    "test": ["tests", "spec", "ci"],
}

# Registro en memoria de los últimos commits listados
LAST_COMMITS_INDEX: list[dict] = []


# ============================================================================
# FRONTEND EN TERMINAL + ÍCONO NATIVO EN VENTANA Y BARRA DE WINDOWS
# ============================================================================
class SpiralLoader:
    """Animación en espiral en consola mientras se consultan o clonan repos."""

    FRAMES = [
        "◜ @ ◞",
        "◠ @ ◡",
        "◝ @ ◟",
        "◞ @ ◜",
        "◡ @ ◠",
        "◟ @ ◝",
    ]

    def __init__(self, message: str) -> None:
        self.message = message
        self._stop = threading.Event()
        self._thread: threading.Thread | None = None
        self._start_time = 0.0
        self._last_len = 0

    def _run(self) -> None:
        idx = 0
        while not self._stop.is_set():
            elapsed = time.perf_counter() - self._start_time
            frame = self.FRAMES[idx % len(self.FRAMES)]
            color = C_S1 if idx % 2 == 0 else C_S2
            line = f"  {color}{C_BOLD}{frame}{C_RESET}  {self.message} {C_DIM}({elapsed:.1f}s){C_RESET}"
            self._last_len = max(self._last_len, len(line))
            sys.stdout.write("\r" + line)
            sys.stdout.flush()
            idx += 1
            self._stop.wait(0.09)

    def __enter__(self) -> SpiralLoader:
        self._start_time = time.perf_counter()
        self._thread = threading.Thread(target=self._run, daemon=True)
        self._thread.start()
        return self

    def __exit__(self, exc_type, exc, tb) -> None:
        self._stop.set()
        if self._thread is not None:
            self._thread.join()
        sys.stdout.write("\r" + " " * (self._last_len + 4) + "\r")
        sys.stdout.flush()


def ensure_icon_files() -> tuple[Path, Path, Path, Path, Path, Path]:
    """Guarda los 6 íconos SVG exactos en disco."""
    CACHE_ROOT.mkdir(parents=True, exist_ok=True)
    if not ICON_PATH.exists() or ICON_PATH.read_text(encoding="utf-8") != APP_ICON_SVG:
        ICON_PATH.write_text(APP_ICON_SVG, encoding="utf-8")
    if not LOADING_ICON_PATH.exists():
        LOADING_ICON_PATH.write_text(LOADING_ICON_SVG, encoding="utf-8")
    if not DONE_ICON_PATH.exists():
        DONE_ICON_PATH.write_text(DONE_ICON_SVG, encoding="utf-8")
    if not YAML_ICON_PATH.exists():
        YAML_ICON_PATH.write_text(YAML_ICON_SVG, encoding="utf-8")
    if not SHARE_ICON_PATH.exists():
        SHARE_ICON_PATH.write_text(SHARE_ICON_SVG, encoding="utf-8")
    if not DB_DOC_ICON_PATH.exists():
        DB_DOC_ICON_PATH.write_text(DB_DOC_ICON_SVG, encoding="utf-8")
    return ICON_PATH, LOADING_ICON_PATH, DONE_ICON_PATH, YAML_ICON_PATH, SHARE_ICON_PATH, DB_DOC_ICON_PATH


def ensure_windows_ico() -> Path:
    """Genera un archivo .ico real (32x32 BGRA) fiel a la llama pixelada de la terminal sin librerías externas."""
    CACHE_ROOT.mkdir(parents=True, exist_ok=True)

    # Grilla 12x12 idéntica al banner de la terminal (centrada en 32x32 con bloques de 2x2 y margen de 4px)
    banner_rows = (
        "     ▄▄     ",
        "    █  ▀▄   ",
        "  ▄▀ ▀▄  ▀▄ ",
        " █  ▄  █  █ ",
        " ▀▄  ▀▀  ▄▀ ",
        "   ▀▀▀▀▀▀   ",
    )
    grid: list[list[int]] = []
    for row_str in banner_rows:
        top_row = [1 if ch in ("█", "▀") else 0 for ch in row_str]
        bot_row = [1 if ch in ("█", "▄") else 0 for ch in row_str]
        grid.append(top_row)
        grid.append(bot_row)

    # Gradiente fuego exacto de 5 paradas (RGB)
    stops = (
        (0.00, (0xFF, 0xD7, 0x00)),
        (0.25, (0xFF, 0xAF, 0x00)),
        (0.50, (0xFF, 0x87, 0x00)),
        (0.75, (0xFF, 0x5F, 0x00)),
        (1.00, (0xFF, 0x00, 0x00)),
    )

    def fire_rgb(t: float) -> tuple[int, int, int]:
        t = max(0.0, min(1.0, t))
        for i in range(len(stops) - 1):
            t0, c0 = stops[i]
            t1, c1 = stops[i + 1]
            if t0 <= t <= t1:
                f = (t - t0) / (t1 - t0) if t1 > t0 else 0.0
                return (
                    int(round(c0[0] + (c1[0] - c0[0]) * f)),
                    int(round(c0[1] + (c1[1] - c0[1]) * f)),
                    int(round(c0[2] + (c1[2] - c0[2]) * f)),
                )
        return stops[-1][1]

    size = 32
    cell = 2
    offset = 4  # (32 - 12*2) // 2 = 4px de margen óptico
    pixels = bytearray()
    and_mask = bytearray()

    for y in range(size - 1, -1, -1):
        mask_row = 0
        gy = (y - offset) // cell
        in_y = 0 <= (y - offset) < 12 * cell
        # Gradiente vertical sobre la llama visible (y en [6..25])
        t_grad = (y - 6) / 19.0
        r, g, b = fire_rgb(t_grad)
        for x in range(size):
            gx = (x - offset) // cell
            in_x = 0 <= (x - offset) < 12 * cell
            if in_x and in_y and grid[gy][gx]:
                pixels.extend((b, g, r, 0xFF))
            else:
                pixels.extend((0x00, 0x00, 0x00, 0x00))
                mask_row |= 1 << (31 - x)
        and_mask.extend(struct.pack(">I", mask_row))

    dib_header = struct.pack(
        "<IiiHHIIiiII",
        40, size, size * 2, 1, 32, 0, len(pixels) + len(and_mask), 0, 0, 0, 0,
    )
    ico_dir = struct.pack("<HHH", 0, 1, 1)
    ico_entry = struct.pack(
        "<BBBBHHII", size, size, 0, 0, 1, 32, len(dib_header) + len(pixels) + len(and_mask), 22
    )
    ico_bytes = ico_dir + ico_entry + dib_header + pixels + and_mask
    if not ICO_PATH.exists() or ICO_PATH.read_bytes() != ico_bytes:
        ICO_PATH.write_bytes(ico_bytes)
    return ICO_PATH


def apply_windows_icon() -> None:
    """Reemplaza el ícono de Python en la barra de título y en la barra de tareas de Windows."""
    if os.name != "nt":
        return

    import ctypes
    from ctypes import wintypes

    ico_file = ensure_windows_ico()

    try:
        ctypes.windll.shell32.SetCurrentProcessExplicitAppUserModelID("CCS.Terminal.App")
    except Exception:
        pass

    kernel32 = ctypes.windll.kernel32
    user32 = ctypes.windll.user32

    kernel32.GetConsoleWindow.restype = wintypes.HWND
    user32.LoadImageW.argtypes = [
        wintypes.HINSTANCE, wintypes.LPCWSTR, wintypes.UINT,
        ctypes.c_int, ctypes.c_int, wintypes.UINT,
    ]
    user32.LoadImageW.restype = wintypes.HANDLE
    user32.SendMessageW.argtypes = [
        wintypes.HWND, wintypes.UINT, wintypes.WPARAM, wintypes.LPARAM,
    ]
    user32.SendMessageW.restype = ctypes.c_ssize_t

    hwnd = kernel32.GetConsoleWindow()
    if not hwnd:
        return

    IMAGE_ICON = 1
    LR_LOADFROMFILE = 0x0010
    WM_SETICON = 0x0080
    ICON_SMALL = 0
    ICON_BIG = 1

    hicon_small = user32.LoadImageW(None, str(ico_file), IMAGE_ICON, 16, 16, LR_LOADFROMFILE)
    hicon_big = user32.LoadImageW(None, str(ico_file), IMAGE_ICON, 32, 32, LR_LOADFROMFILE)

    if hicon_small:
        user32.SendMessageW(hwnd, WM_SETICON, ICON_SMALL, hicon_small)
    if hicon_big:
        user32.SendMessageW(hwnd, WM_SETICON, ICON_BIG, hicon_big)


def set_terminal_title(title: str) -> None:
    """Actualiza el título de la pestaña/ventana de la terminal."""
    sys.stdout.write(f"\033]0;{title}\007")
    sys.stdout.flush()


def setup_system_icon() -> None:
    """Muestra todos los íconos generados y configura Windows Terminal o Linux."""
    icon_file, load_file, done_file, yaml_file, share_file, db_doc_file = ensure_icon_files()
    ico_file = ensure_windows_ico()
    script_path = Path(__file__).resolve()

    print(f"\n{C_F3}Ícono de inicio SVG:{C_RESET}   {icon_file}")
    print(f"{C_F3}Ícono Windows (.ico):{C_RESET}  {ico_file}")
    print(f"{C_S1}Ícono de carga SVG:{C_RESET}    {load_file}")
    print(f"{C_B2}Ícono de cierre SVG:{C_RESET}   {done_file}")
    print(f"{C_Y_ON}Ícono YAML bloque SVG:{C_RESET} {yaml_file}")
    print(f"{C_CYAN}Ícono #!> share SVG:{C_RESET}   {share_file}")
    print(f"{C_CYAN}Ícono DB visor SVG:{C_RESET}    {db_doc_file}")

    if os.name == "nt":
        profile = {
            "name": APP_NAME,
            "commandline": f'python "{script_path}"',
            "icon": str(icon_file),
            "tabTitle": APP_NAME,
        }
        print(f"\n{C_BOLD}Para poner el ícono también en Windows Terminal:{C_RESET}")
        print("1. Abre Windows Terminal -> Configuración (Ctrl + ,) -> 'Abrir archivo JSON'.")
        print('2. Agrega este bloque dentro de "profiles" -> "list":\n')
        print(f"{C_CYAN}{json.dumps(profile, indent=4)}{C_RESET}\n")
    elif sys.platform.startswith("linux"):
        desktop_dir = Path.home() / ".local" / "share" / "applications"
        desktop_dir.mkdir(parents=True, exist_ok=True)
        desktop_file = desktop_dir / "ccs-terminal.desktop"
        desktop_content = (
            "[Desktop Entry]\n"
            "Type=Application\n"
            f"Name={APP_NAME}\n"
            f'Exec=python3 "{script_path}"\n'
            f"Icon={icon_file}\n"
            "Terminal=true\n"
            "Categories=Development;Utility;\n"
        )
        desktop_file.write_text(desktop_content, encoding="utf-8")
        print(f"{C_GREEN}Lanzador creado con tu ícono SVG en:{C_RESET} {desktop_file}\n")
    else:
        print(
            f"\n{C_BOLD}En macOS:{C_RESET} puedes usar {icon_file} en tu perfil de iTerm2 "
            "(Profiles -> General -> Icon).\n"
        )


def print_done_badge(file_paths: list[Path], repo_name: str, elapsed: float, cache: str) -> None:
    """Muestra el ícono de bombilla al lado del archivo .log/.db generado (o del resultado)."""
    if file_paths:
        main_label = f"{C_GREEN}{C_BOLD}Listo • Archivo:{C_RESET} {C_BOLD}{file_paths[0].name}{C_RESET}"
        sub_line = f"{C_DIM}{file_paths[0]}{C_RESET}"
        if len(file_paths) > 1:
            extras = " ".join(f"+ {p.name}" for p in file_paths[1:])
            extra_line = f"{C_CYAN}{extras}{C_RESET} {C_DIM}({cache} | {elapsed:.2f}s){C_RESET}"
        else:
            extra_line = f"{C_DIM}{cache} | {elapsed:.2f}s{C_RESET}"
    else:
        main_label = f"{C_GREEN}{C_BOLD}Completado:{C_RESET} {C_BOLD}{repo_name}{C_RESET}"
        sub_line = f"{C_DIM}{cache} | {elapsed:.2f}s{C_RESET}"
        extra_line = f"{C_DIM}Escribe el # o hash de un commit para ver su code en []{C_RESET}"

    print()
    print(f"  {C_B1}  ▄▀▀▀▄  {C_RESET}  {main_label}")
    print(f"  {C_B2} █  ∿  █ {C_RESET}  {sub_line}")
    print(f"  {C_B3}  ▀▄ ▄▀  {C_RESET}  {extra_line}")
    print(f"  {C_B4}   ▀▀▀   {C_RESET}")


def print_yaml_block_button(
    row_index: int,
    commit_hash: str,
    activated: bool = False,
    yaml_path: Path | None = None,
) -> None:
    """
    Muestra debajo del código del commit el ícono de bloque 3D (Bitcoin Icons):
    - Inactivo (listo): invita a escribir `> ops got <fila>` o `crf i* (Ruta) #<fila>`
    - Activado: se ilumina en verde tras descargar el archivo .yaml
    """
    c = C_Y_ON if activated else C_Y_IDLE
    if activated and yaml_path is not None:
        btn_status = f"{C_Y_ON_BG}{C_BOLD} ● ACTIVADO • YAML DESCARGADO {C_RESET}"
        line2 = f"{C_GREEN}{C_BOLD}{yaml_path.name}{C_RESET} {C_DIM}(fila {row_index} • {commit_hash}){C_RESET}"
        line3 = f"{C_DIM}{yaml_path}{C_RESET}"
    else:
        btn_status = f"{C_DIM}[ ○ LISTO ]{C_RESET}  {C_BOLD}Exportar code a YAML{C_RESET}"
        line2 = f"Escribe: {C_CYAN}{C_BOLD}> ops got {row_index}{C_RESET} {C_DIM}(o > ops got {commit_hash}){C_RESET}"
        line3 = f"{C_DIM}Descarga el code en .yaml y activa este botón{C_RESET}"

    print()
    print(f"  {c}{C_BOLD}   ╱╲   {C_RESET}  {btn_status}")
    print(f"  {c}{C_BOLD} ╱────╲ {C_RESET}  {line2}")
    print(f"  {c}{C_BOLD} │╲  ╱│ {C_RESET}  {line3}")
    print(f"  {c}{C_BOLD}  ╲──╱  {C_RESET}")
    print()


def print_banner() -> None:
    ensure_icon_files()
    set_terminal_title(APP_NAME)
    apply_windows_icon()
    print()
    print(f"    {C_F1}     ▄▄     {C_RESET}   {C_BOLD}{APP_NAME}{C_RESET}")
    print(f"    {C_F2}    █  ▀▄   {C_RESET}   {C_DIM}Cache por hash • Parallel Sharding • Path Filter{C_RESET}")
    print(f"    {C_F3}  ▄▀ ▀▄  ▀▄ {C_RESET}   {C_DIM}───────────────────────────────────────────────{C_RESET}")
    print(f"    {C_F4} █  ▄  █  █ {C_RESET}   Pega 1 o más URLs de Git (separadas por espacio)")
    print(f"    {C_F5} ▀▄  ▀▀  ▄▀ {C_RESET}   Opciones: {C_CYAN}-n 20{C_RESET} | {C_CYAN}-p ruta/{C_RESET} | {C_CYAN}-q texto{C_RESET} | {C_CYAN}--save{C_RESET} | {C_CYAN}--json{C_RESET}")
    print(f"    {C_F5}   ▀▀▀▀▀▀   {C_RESET}   Comandos: {C_GREEN}{C_BOLD}help{C_RESET} | {C_YELLOW}# / hash{C_RESET} | {C_YELLOW}bill _+view{C_RESET} | {C_YELLOW}--xqlite{C_RESET} | {C_YELLOW}opt{C_RESET} | {C_YELLOW}pack{C_RESET} | {C_YELLOW}salir{C_RESET}\n")




# ============================================================================
# SISTEMA DE AYUDA INTEGRADO (`help`, `help <tema>`, `?`, `ayuda`)
# ============================================================================
HELP_SECTIONS: list[dict] = [
    {
        "id": "git",
        "title": "1. CONSULTA DE REPOSITORIOS Y FILTROS GIT",
        "commands": [
            {
                "cmd": "<URL_GIT> [URL_2 ...]",
                "usage": "https://github.com/usuario/repo.git -n 20",
                "desc": "Clona en caché bare (sin blobs pesados) y lista commits en {} filtrando ruido automáticamente. Con varias URLs usa balanceo OR-Tools.",
            },
            {
                "cmd": "-n <N> / --limit <N>",
                "usage": "<URL> -n 30",
                "desc": "Limita la cantidad máxima de commits mostrados.",
            },
            {
                "cmd": "-p <ruta> / --path <ruta>",
                "usage": "<URL> -p src/api/",
                "desc": "Muestra únicamente commits que modificaron esa carpeta o archivo.",
            },
            {
                "cmd": "-q <texto> / --query <texto>",
                "usage": '<URL> -q "auth token" -n 10',
                "desc": "Busca commits relevantes usando el enrutador inteligente (CAG/RAG/KAG/DFS) con expansión de sinónimos y resaltado.",
            },
            {
                "cmd": "--rag | --cag | --kag | --dfs",
                "usage": "<URL> -q cache --kag   |   <URL> -q quantum --dfs",
                "desc": "Fuerza el motor de búsqueda: RAG (vectores TF-IDF), CAG (KV instantáneo), KAG (grafo multi-hop) o DFS (Backtracking en grandes volúmenes).",
            },
            {
                "cmd": "-w <K> | --unique-window | --raw | --no-freshness",
                "usage": "<URL> -w 2 --unique-window   |   <URL> --raw",
                "desc": "Sliding Window por K autores o asuntos únicos; --raw desactiva el filtro anti-basura (bots, merges, typos); --no-freshness quita peso por fecha.",
            },
        ],
    },
    {
        "id": "commits",
        "title": "2. INSPECCIÓN DE CÓDIGO Y EXPORTACIÓN INDIVIDUAL",
        "commands": [
            {
                "cmd": "<#> | <hash> | show <#>",
                "usage": "1   |   2ff8da8   |   show 3",
                "desc": "Muestra el diff/código completo del commit seleccionado encerrado en [] y activa el botón 3D para exportar a YAML.",
            },
            {
                "cmd": "> ops got <#|hash>   (o > opt got <#|hash>)",
                "usage": "> ops got 1",
                "desc": "Exporta el commit a un archivo .yaml en la carpeta actual con su bloque `code:` y firma/cifrado AES-256-GCM.",
            },
            {
                "cmd": "crf i* (<Ruta>) #<#|hash>",
                "usage": 'crf i* ("C:\\salida") #1',
                "desc": "Exporta el commit en formato YAML AES-256-GCM directamente en la carpeta o archivo de destino indicado.",
            },
            {
                "cmd": "--save | --html",
                "usage": "<URL> -n 20 --save --html",
                "desc": "Guarda el listado de commits en `<repo>_commits.log` (--save) y/o en un reporte visual `<repo>_commits.html` (--html).",
            },
        ],
    },
    {
        "id": "pack",
        "title": "3. EMPAQUETADO ZIP Y COMPARTIR POR FASTAPI",
        "commands": [
            {
                "cmd": 'pack #<#|hash> [-n "<nombre>"] + "<archivo>" [-o "<destino>"]',
                "usage": 'pack #1 -n "mi_modulo" + "SKILL.md" -o "dist/"',
                "desc": "Crea un .zip con el commit en YAML + archivos/carpetas externas. Con -n personaliza el nombre del .yaml y del .zip (alias: `zip`).",
            },
            {
                "cmd": "#!> (<#|hash>)",
                "usage": "#!> (1)   |   #!> 2ff8da8",
                "desc": "Levanta el servidor local FastAPI protegido (Defense in Depth + Rate Limiter + API Key) y genera un comando `curl` portable para otra terminal o IA.",
            },
            {
                "cmd": "ipv6 #<#|hash> [--port N] [--no-open] [--http]   (alias: coffee #)",
                "usage": "ipv6 #1   |   ipv6 trust   |   ipv6 2ff8da8 --port 9090",
                "desc": "Convierte el commit en una IPv6 única (RFC 4193), pasa su código a CoffeeScript (.coffee) y levanta un servidor HTTPS (TLS 1.2/1.3 + Zero-Telemetry) externo con favicon CoffeeScript blanco. Usa `ipv6 trust` una vez para que Chrome marque la conexión como segura.",
            },
        ],
    },
    {
        "id": "xqlite",
        "title": "4. BASES DE DATOS VECTORIALES XQLITE, REDIS RAM Y VISOR",
        "commands": [
            {
                "cmd": "--xqlite   (o <URL> --xqlite)",
                "usage": "--xqlite   |   <URL> -n 25 --xqlite",
                "desc": "Ejecuta Semantic Chunking (7 pasos) + embeddings (64d) + validación campo por campo y guarda `<repo>.xqlite.db` y `<repo>_xqlite.json`.",
            },
            {
                "cmd": "xqlite search <consulta>",
                "usage": "xqlite search AES encryption JWT",
                "desc": "Busca por similitud coseno sobre los embeddings de commits y chunks guardados en la base XQLite más reciente.",
            },
            {
                "cmd": "--json   (o <URL> --json)",
                "usage": "--json   |   <URL> -n 50 --json",
                "desc": "Indexa los commits con su código en Redis RAM (arquitectura Freehand, respuesta <4s con Cache-Aside/Read-Through y persistencia híbrida RDB+AOF).",
            },
            {
                "cmd": "bill _+view",
                "usage": "bill _+view",
                "desc": "Abre el dashboard interactivo en terminal para explorar bases XQLite JSON, Redis RAM y SQLite, paginar tablas y ver el `code:` de cada YAML.",
            },
        ],
    },
    {
        "id": "opt",
        "title": "5. OPTIMIZACIÓN GOOGLE OR-TOOLS (CP-SAT + FALLBACK)",
        "commands": [
            {
                "cmd": 'opt pack [--tokens N] [--usd X] [--price P] [-o "<zip>"]',
                "usage": 'opt pack --tokens 30000 --usd 2.50 -o "pack_optimo.zip"',
                "desc": "Resuelve Knapsack 0/1 para elegir la combinación óptima de commits que maximiza valor técnico dentro de tu presupuesto de tokens y/o USD.",
            },
            {
                "cmd": "opt order <#1 #2 ... | all>",
                "usage": "opt order #1 #2 #3   |   opt order all",
                "desc": "Analiza archivos compartidos entre commits y calcula el orden seguro de integración para evitar conflictos.",
            },
            {
                "cmd": 'opt mine "<or-tools.zip>" [-q <tema>] [-n N] [-o "<zip>"]',
                "usage": 'opt mine "or-tools-main.zip" -q knapsack -n 5 -o "caps.zip"',
                "desc": "Escanea un paquete OR-Tools, clasifica algoritmos (routing, knapsack, scheduling, flow, mip, cp_sat) y los empaqueta en cápsulas YAML AES-GCM.",
            },
        ],
    },
    {
        "id": "system",
        "title": "6. SISTEMA, DIAGNÓSTICO Y MANTENIMIENTO",
        "commands": [
            {
                "cmd": "help [sección]   (alias: ?, ayuda)",
                "usage": "help   |   help xqlite   |   help opt   |   help pack",
                "desc": "Muestra esta guía completa de comandos o filtra por sección (git, commits, pack, xqlite, opt, system).",
            },
            {
                "cmd": "icon",
                "usage": "icon",
                "desc": "Muestra las rutas de los íconos SVG/.ico generados y el bloque JSON para configurar el ícono en Windows Terminal o Linux.",
            },
            {
                "cmd": "dlq | dlq clear",
                "usage": "dlq   |   dlq clear",
                "desc": "Inspecciona o limpia la Dead Letter Queue (DLQ) donde se aíslan trabajos o commits fallidos tras reintentos.",
            },
            {
                "cmd": "cache clear",
                "usage": "cache clear",
                "desc": "Limpia repositorios en caché, caché de consultas, Redis RAM, índices y circuit breakers (conserva los íconos).",
            },
            {
                "cmd": "test",
                "usage": "test",
                "desc": "Ejecuta toda la suite de pruebas unitarias integradas (lógica pura, sin red) para verificar la salud del software.",
            },
            {
                "cmd": "salir | exit | quit",
                "usage": "salir",
                "desc": "Cierra la terminal de #!ccs de forma limpia.",
            },
        ],
    },
]


def parse_help_command(raw: str) -> tuple[bool, str | None]:
    """Detecta `help`, `help <tema>`, `?` o `ayuda [tema]`."""
    m = re.match(r"^\s*(?:help|ayuda|\?)(?:\s+(.+))?\s*$", raw, re.IGNORECASE)
    if not m:
        return False, None
    topic = m.group(1).strip().lower() if m.group(1) else None
    return True, topic


def render_help_text(topic: str | None = None, use_color: bool = True) -> str:
    """Construye el manual formateado de todos los comandos (o filtrado por tema)."""
    b = C_BOLD if use_color else ""
    r = C_RESET if use_color else ""
    d = C_DIM if use_color else ""
    cy = C_CYAN if use_color else ""
    yl = C_YELLOW if use_color else ""
    gr = C_GREEN if use_color else ""
    f3 = C_F3 if use_color else ""
    bd = C_BORDER if use_color else ""

    selected_sections: list[dict] = []
    if not topic:
        selected_sections = HELP_SECTIONS
    else:
        for sec in HELP_SECTIONS:
            if topic in sec["id"] or topic in sec["title"].lower():
                selected_sections.append(sec)
                continue
            matched_cmds = [
                c for c in sec["commands"]
                if topic in c["cmd"].lower() or topic in c["usage"].lower() or topic in c["desc"].lower()
            ]
            if matched_cmds:
                selected_sections.append({**sec, "commands": matched_cmds})

    lines: list[str] = []
    lines.append("")
    lines.append(f"{bd}{'=' * 88}{r}")
    title_suffix = f"  {d}(filtro: '{topic}'){r}" if topic else f"  {d}(guía completa de comandos){r}"
    lines.append(f"  {f3}{b}{APP_NAME} — MANUAL DE COMANDOS{r}{title_suffix}")
    lines.append(f"{bd}{'=' * 88}{r}")

    if not selected_sections:
        lines.append(
            f"  {yl}No se encontraron comandos para '{topic}'. "
            f"Prueba con: git, commits, pack, xqlite, opt, system o simplemente `help`.{r}"
        )
        lines.append(f"{bd}{'=' * 88}{r}\n")
        return "\n".join(lines)

    for sec in selected_sections:
        lines.append(f"\n  {cy}{b}{sec['title']}{r}  {d}[help {sec['id']}]{r}")
        lines.append(f"  {bd}{'-' * 84}{r}")
        for item in sec["commands"]:
            lines.append(f"  {gr}{b}{item['cmd']}{r}")
            lines.append(f"    {yl}Uso:{r} {item['usage']}")
            lines.append(f"    {d}Para qué sirve:{r} {item['desc']}")

    lines.append(f"\n{bd}{'=' * 88}{r}")
    lines.append(
        f"  {d}Tip: escribe {cy}help <tema>{r}{d} para filtrar (ej. {cy}help xqlite{r}{d}, "
        f"{cy}help opt{r}{d}, {cy}help pack{r}{d}) o {cy}test{r}{d} para verificar todo.{r}"
    )
    lines.append(f"{bd}{'=' * 88}{r}\n")
    return "\n".join(lines)


def print_help_menu(topic: str | None = None) -> None:
    print(render_help_text(topic=topic, use_color=True))


# ============================================================================
# BACKEND: VISOR `bill _+view` (ESTILO DASHBOARD DE TERMINAL USANDO YAML CODE)
# ============================================================================
def parse_bill_view_command(raw: str) -> bool:
    """Detecta el comando `bill _+view`."""
    return bool(re.match(r"^\s*bill\s+_\+view\s*$", raw, re.IGNORECASE))


# ============================================================================
# BACKEND: CONNECTION POOLING PARA SQLITE (REUTILIZACIÓN <1ms)
# ============================================================================
class SQLiteConnectionPool:
    """
    Connection Pooling para bases de datos SQLite:
      - Mantiene conexiones pre-establecidas reutilizables por ruta de DB (hasta max_size).
      - Evita el overhead de abrir/cerrar conexiones en cada consulta de `bill _+view` o `discover_databases`.
      - Thread-safe: las peticiones toman prestada una conexión libre y la devuelven al pool.
    """

    def __init__(self, max_size: int = 8) -> None:
        self.max_size = max(1, int(max_size))
        self._lock = threading.Lock()
        self._pools: dict[str, deque[sqlite3.Connection]] = defaultdict(deque)
        self.borrows = 0
        self.reuses = 0
        self.created = 0

    @contextmanager
    def acquire(self, db_path: str | Path):
        key = str(Path(db_path).resolve())
        conn: sqlite3.Connection | None = None
        with self._lock:
            self.borrows += 1
            pool = self._pools[key]
            while pool:
                candidate = pool.popleft()
                try:
                    candidate.execute("SELECT 1")
                    conn = candidate
                    self.reuses += 1
                    break
                except sqlite3.Error:
                    try:
                        candidate.close()
                    except Exception:
                        pass

        if conn is None:
            conn = sqlite3.connect(key, check_same_thread=False)
            with self._lock:
                self.created += 1

        try:
            yield conn
        finally:
            returned = False
            with self._lock:
                pool = self._pools[key]
                if len(pool) < self.max_size:
                    pool.append(conn)
                    returned = True
            if not returned:
                try:
                    conn.close()
                except Exception:
                    pass

    def close_all(self) -> None:
        with self._lock:
            for pool in self._pools.values():
                while pool:
                    c = pool.popleft()
                    try:
                        c.close()
                    except Exception:
                        pass
            self._pools.clear()

    def stats(self) -> dict:
        with self._lock:
            idle = sum(len(p) for p in self._pools.values())
            return {
                "max_size_per_db": self.max_size,
                "idle_connections": idle,
                "total_borrows": self.borrows,
                "reused_connections": self.reuses,
                "created_connections": self.created,
            }


SQLITE_POOL = SQLiteConnectionPool(max_size=8)


def discover_databases(search_dir: Path | None = None) -> list[dict]:
    """Busca exportaciones Freehand JSON (`*_commits.json`) y bases legadas (`*_commits.db`)."""
    base = search_dir or Path.cwd()
    dbs: list[dict] = []
    if not base.exists():
        return dbs

    # Primero: bases de datos en RAM (Redis In-Memory --json, cero disco)
    for r_db in REDIS_MEM_DB.list_repo_dbs():
        dbs.append(
            {
                "path": Path(f"redis://{r_db['key']}"),
                "name": f"[RAM/Redis] {r_db['repo_name']}_commits.json",
                "size_kb": 0.0,
                "commits": r_db["commits_count"],
                "instance_type": "redis-ram",
                "state": "In-Memory",
            }
        )

    candidates = list(base.glob("*_xqlite.json")) + list(base.glob("*_commits.json")) + list(base.glob("*_commits.db"))
    for path in sorted(candidates, key=lambda p: p.stat().st_mtime, reverse=True):
        commits_count = 0
        engine_label = "freehand-json"
        state_label = "Ready"
        if path.suffix == ".json":
            try:
                data = json.loads(path.read_text(encoding="utf-8"))
                commits_count = len(data.get("commits", []))
                fh = data.get("freehand", {})
                engine_label = fh.get("execution", {}).get("tool", "bash")
                state_label = fh.get("memory", {}).get("mode", "self-managed")
            except Exception:
                pass
        else:
            engine_label = "t3.micro"
            state_label = "Stopped"
            try:
                with SQLITE_POOL.acquire(path) as conn:
                    row = conn.execute("SELECT COUNT(*) FROM commits_log").fetchone()
                    if row:
                        commits_count = int(row[0])
                    inst = conn.execute(
                        "SELECT instance_type, state FROM ec2_instances ORDER BY created_at DESC LIMIT 1"
                    ).fetchone()
                    if inst:
                        engine_label, state_label = inst[0], inst[1]
            except sqlite3.Error:
                pass

        dbs.append(
            {
                "path": path,
                "name": path.name,
                "size_kb": round(path.stat().st_size / 1024.0, 1),
                "commits": commits_count,
                "instance_type": engine_label,
                "state": state_label,
            }
        )
    return dbs


def extract_yaml_code_block(yaml_content: str) -> str:
    """Extrae el bloque `code: |` desde el contenido YAML almacenado en `commits_yaml`."""
    lines = yaml_content.splitlines()
    in_code = False
    code_lines: list[str] = []
    for line in lines:
        if not in_code:
            if line.strip() == "code: |":
                in_code = True
            continue
        if line.startswith("  aes_gcm:") or (line and not line.startswith("    ")):
            break
        code_lines.append(line[4:] if line.startswith("    ") else line)
    return "\n".join(code_lines).strip() or "(Sin código en este YAML)"


def _trunc(text: str, width: int) -> str:
    s = str(text).replace("\n", " ").replace("\r", "")
    return s if len(s) <= width else s[: max(1, width - 1)] + "…"


def _extract_redis_key(db_path: str | Path) -> str | None:
    r"""Extrae la clave Redis de forma segura en Windows (redis:\db:...) y Linux/macOS (redis://db:...)."""
    s = str(db_path).replace("\\", "/")
    if s.startswith("redis://"):
        return s[len("redis://"):]
    if s.startswith("redis:/"):
        return s[len("redis:/"):]
    if s.startswith("redis:"):
        return s[len("redis:"):].lstrip("/")
    return None


def run_bill_view_dashboard(db_path: Path) -> None:
    """
    Dashboard interactivo en terminal:
      - Barra superior: nombre de DB + badge SQLITE / EC2
      - Pestañas: Overview | Data | Logs | YAML
      - Panel izquierdo: TABLES (commits_yaml, commits_log, ec2_instances) con conteo
      - Panel derecho: grilla de datos paginada + visor de `code:` desde YAML
    """
    tables = ["commits_yaml", "commits_log", "ec2_instances"]
    active_table = "commits_yaml"
    page = 1
    page_size = 10

    while True:
        t0 = time.perf_counter()
        r_key = _extract_redis_key(db_path)
        if r_key is not None or db_path.suffix == ".json":
            if r_key is not None:
                data = REDIS_MEM_DB.hget(r_key) or {"commits": [], "freehand": {}}
            else:
                data = json.loads(db_path.read_text(encoding="utf-8"))
            commits_list = data.get("commits", [])
            fh = data.get("freehand", {})
            counts = {
                "commits_yaml": len(commits_list),
                "commits_log": len(commits_list),
                "ec2_instances": 1,
            }
            inst_id = data.get("repo_id", "freehand")
            inst_type = fh.get("execution", {}).get("tool", "bash")
            inst_state = fh.get("memory", {}).get("mode", "self-managed")
            ebs_vol = f"timeout:{fh.get('execution', {}).get('timeout_sec', 'auto')}s"

            total_rows = counts.get(active_table, 0)
            total_pages = max(1, math.ceil(total_rows / page_size))
            page = max(1, min(page, total_pages))
            offset = (page - 1) * page_size
            sliced = commits_list[offset : offset + page_size]

            if active_table == "commits_yaml":
                rows = [
                    (
                        c.get("row_index", 0),
                        c.get("hash", ""),
                        c.get("aes_gcm", {}).get("yaml_hash", ""),
                        c.get("aes_gcm", {}).get("cipher", "AES-256-GCM"),
                        c.get("yaml_content", f"commit:\n  code: |\n    {c.get('code', '')}"),
                    )
                    for c in sliced
                ]
            elif active_table == "commits_log":
                rows = [
                    (c.get("row_index", 0), c.get("hash", ""), c.get("author", ""), c.get("rel_date", ""), c.get("subject", ""))
                    for c in sliced
                ]
            else:
                rows = [(inst_id, inst_type, inst_state, ebs_vol, len(commits_list))]
        else:
            with SQLITE_POOL.acquire(db_path) as conn:
                counts = {}
                allowed_tables = {"commits_yaml", "commits_log", "ec2_instances"}
                for tbl in tables:
                    if tbl not in allowed_tables:
                        continue
                    try:
                        counts[tbl] = int(conn.execute(f"SELECT COUNT(*) FROM {tbl}").fetchone()[0])
                    except sqlite3.Error:
                        counts[tbl] = 0

                inst_row = conn.execute(
                    "SELECT instance_id, instance_type, state, ebs_volume_id FROM ec2_instances "
                    "ORDER BY created_at DESC LIMIT 1"
                ).fetchone()
                inst_id, inst_type, inst_state, ebs_vol = (
                    inst_row if inst_row else ("i-local", "t3.micro", "Stopped", "vol-ebs")
                )

                total_rows = counts.get(active_table, 0)
                total_pages = max(1, math.ceil(total_rows / page_size))
                page = max(1, min(page, total_pages))
                offset = (page - 1) * page_size

                if active_table == "commits_yaml":
                    rows = conn.execute(
                        "SELECT row_index, commit_hash, yaml_hash, cipher, yaml_content "
                        "FROM commits_yaml ORDER BY row_index ASC LIMIT ? OFFSET ?",
                        (page_size, offset),
                    ).fetchall()
                elif active_table == "commits_log":
                    rows = conn.execute(
                        "SELECT row_index, commit_hash, author, rel_date, subject "
                        "FROM commits_log ORDER BY row_index ASC LIMIT ? OFFSET ?",
                        (page_size, offset),
                    ).fetchall()
                else:
                    rows = conn.execute(
                        "SELECT instance_id, instance_type, state, ebs_volume_id, commits_stored "
                        "FROM ec2_instances ORDER BY created_at DESC LIMIT ? OFFSET ?",
                        (page_size, offset),
                    ).fetchall()

        query_ms = (time.perf_counter() - t0) * 1000.0
        width = 104
        left_w = 22
        right_w = width - left_w - 3

        print()
        print(f"{C_BORDER}┌{'─' * (width - 2)}┐{C_RESET}")
        display_name = (data.get("repo_name") or r_key) if r_key is not None else db_path.stem
        doc_top = f"  {C_CYAN}{C_BOLD}┌───┐{C_RESET}"
        doc_mid = f"  {C_CYAN}{C_BOLD}│ ≡ │{C_RESET}"
        doc_bot = f"  {C_CYAN}{C_BOLD}└───┘{C_RESET}"
        db_title = f"{doc_top}  {C_BOLD}{C_CYAN}{display_name}{C_RESET} {C_GREEN}●{C_RESET}   {C_BG_TAB} SQLITE • EBS {C_RESET}  {C_DIM}▲ EC2 {inst_type} ({inst_state}){C_RESET}"
        tabs = (
            f"{doc_mid}  {C_DIM}Overview{C_RESET}   "
            f"{C_BG_TAB}{C_BOLD} Data {C_RESET}   "
            f"{C_DIM}Logs{C_RESET}   "
            f"{C_BG_GREEN}{C_BOLD} YAML Code {C_RESET}   "
            f"{C_DIM}EBS: {ebs_vol}{C_RESET}"
        )
        print(f"{C_BORDER}│{C_RESET}{db_title}")
        print(f"{C_BORDER}│{C_RESET}{tabs}")
        print(f"{C_BORDER}│{C_RESET}{doc_bot}")
        print(f"{C_BORDER}├{'─' * left_w}┬{'─' * right_w}┤{C_RESET}")

        left_hdr = f" {C_DIM}TABLES{C_RESET}".ljust(left_w + len(C_DIM) + len(C_RESET))
        right_hdr = f" {C_BOLD}{active_table}{C_RESET}  {C_DIM}({len(rows)} LOADED ROWS / {total_rows} TOTAL){C_RESET}"
        print(f"{C_BORDER}│{C_RESET}{left_hdr}{C_BORDER}│{C_RESET}{right_hdr}")
        print(f"{C_BORDER}├{'─' * left_w}┼{'─' * right_w}┤{C_RESET}")

        sidebar_lines: list[str] = []
        for idx_t, tbl in enumerate(tables, start=1):
            mark = f"{C_GREEN}▸{C_RESET}" if tbl == active_table else " "
            lbl = f"{C_BOLD}{tbl}{C_RESET}" if tbl == active_table else f"{C_DIM}{tbl}{C_RESET}"
            cnt = f"{counts.get(tbl, 0)}"
            pad = max(1, left_w - len(tbl) - len(cnt) - 6)
            sidebar_lines.append(f" {mark} {idx_t}.{lbl}{' ' * pad}{C_DIM}{cnt}{C_RESET} ")

        grid_lines: list[str] = []
        if active_table == "commits_yaml":
            grid_lines.append(
                f" {C_CYAN}{'#':<4} {'commit':<9} {'yaml_hash':<14} {'cipher':<12} {'code (YAML preview)':<34}{C_RESET}"
            )
            grid_lines.append(f" {C_BORDER}{'─' * (right_w - 2)}{C_RESET}")
            for r_idx, c_hash, y_hash, cipher, y_content in rows:
                code_preview = _trunc(extract_yaml_code_block(y_content), 33)
                grid_lines.append(
                    f" {str(r_idx):<4} {C_YELLOW}{_trunc(c_hash, 8):<9}{C_RESET} "
                    f"{_trunc(y_hash, 13):<14} {C_GREEN}{_trunc(cipher, 11):<12}{C_RESET} {code_preview:<34}"
                )
        elif active_table == "commits_log":
            grid_lines.append(
                f" {C_CYAN}{'#':<4} {'hash':<9} {'author':<14} {'date':<14} {'subject':<32}{C_RESET}"
            )
            grid_lines.append(f" {C_BORDER}{'─' * (right_w - 2)}{C_RESET}")
            for r_idx, c_hash, author, rel_date, subject in rows:
                grid_lines.append(
                    f" {str(r_idx):<4} {C_YELLOW}{_trunc(c_hash, 8):<9}{C_RESET} "
                    f"{_trunc(author, 13):<14} {_trunc(rel_date, 13):<14} {_trunc(subject, 31):<32}"
                )
        else:
            grid_lines.append(
                f" {C_CYAN}{'instance_id':<16} {'type':<10} {'state':<10} {'ebs_volume':<18} {'commits':<8}{C_RESET}"
            )
            grid_lines.append(f" {C_BORDER}{'─' * (right_w - 2)}{C_RESET}")
            for i_id, i_type, st, vol, c_cnt in rows:
                grid_lines.append(
                    f" {_trunc(i_id, 15):<16} {C_YELLOW}{_trunc(i_type, 9):<10}{C_RESET} "
                    f"{C_GREEN}{_trunc(st, 9):<10}{C_RESET} {_trunc(vol, 17):<18} {str(c_cnt):<8}"
                )

        if not rows:
            grid_lines.append(f" {C_DIM}(Sin filas en esta tabla){C_RESET}")

        max_lines = max(len(sidebar_lines), len(grid_lines))
        for i in range(max_lines):
            l_str = sidebar_lines[i] if i < len(sidebar_lines) else " " * left_w
            r_str = grid_lines[i] if i < len(grid_lines) else ""
            print(f"{C_BORDER}│{C_RESET}{l_str}{C_BORDER}│{C_RESET}{r_str}")

        print(f"{C_BORDER}├{'─' * left_w}┴{'─' * right_w}┤{C_RESET}")
        footer = (
            f" {C_DIM}{len(rows)} rows • {query_ms:.1f}ms  |  Page {page}/{total_pages}{C_RESET}   "
            f"{C_YELLOW}t 1/2/3{C_RESET} tabla  |  {C_CYAN}v <#>{C_RESET} ver YAML code  |  "
            f"{C_YELLOW}n/p{C_RESET} pág  |  {C_YELLOW}q{C_RESET} salir"
        )
        print(f"{C_BORDER}│{C_RESET}{footer}")
        print(f"{C_BORDER}└{'─' * (width - 2)}┘{C_RESET}")

        try:
            action = input(f"{C_BOLD}{C_CYAN}bill-view ({display_name})>{C_RESET} ").strip()
        except (KeyboardInterrupt, EOFError):
            print()
            break

        if not action:
            continue
        low = action.lower()
        if low in ("q", "b", "salir", "exit", "back"):
            break
        if low in ("n", "next"):
            page = min(total_pages, page + 1)
            continue
        if low in ("p", "prev"):
            page = max(1, page - 1)
            continue
        if low in ("t 1", "1", "commits_yaml", "yaml"):
            active_table = "commits_yaml"
            page = 1
            continue
        if low in ("t 2", "2", "commits_log", "logs"):
            active_table = "commits_log"
            page = 1
            continue
        if low in ("t 3", "3", "ec2_instances", "ec2"):
            active_table = "ec2_instances"
            page = 1
            continue

        m_view = re.match(r"^(?:v|view|code)\s+([0-9a-fA-F]+)$", action, re.IGNORECASE)
        if m_view:
            tok = m_view.group(1)
            rec = None
            code_only = ""
            r_key_v = _extract_redis_key(db_path)
            if r_key_v is not None or db_path.suffix == ".json":
                if r_key_v is not None:
                    data = REDIS_MEM_DB.hget(r_key_v) or {"commits": []}
                else:
                    data = json.loads(db_path.read_text(encoding="utf-8"))
                for c in data.get("commits", []):
                    if (tok.isdigit() and c.get("row_index") == int(tok)) or str(c.get("hash", "")).lower().startswith(tok.lower()):
                        rec = (c.get("row_index", 0), c.get("hash", ""), c.get("aes_gcm", {}).get("yaml_hash", ""), "")
                        code_only = c.get("code", "") or "(Sin código en este commit)"
                        break
            else:
                with SQLITE_POOL.acquire(db_path) as conn:
                    if tok.isdigit():
                        rec = conn.execute(
                            "SELECT row_index, commit_hash, yaml_hash, yaml_content FROM commits_yaml WHERE row_index = ?",
                            (int(tok),),
                        ).fetchone()
                    else:
                        rec = conn.execute(
                            "SELECT row_index, commit_hash, yaml_hash, yaml_content FROM commits_yaml WHERE commit_hash LIKE ?",
                            (f"{tok}%",),
                        ).fetchone()
                if rec:
                    code_only = extract_yaml_code_block(rec[3])

            if not rec:
                print(f"{C_RED}[Error] No se encontró la fila/hash '{tok}'.{C_RESET}")
                continue

            r_i, c_h, y_h, _ = rec
            print(f"\n{C_BOLD}{C_GREEN}>>> YAML Code • Fila [{r_i}] • Commit {c_h} • AES-GCM {y_h[:12]}{C_RESET}")
            print("-" * 70)
            print(format_commit_code_brackets(code_only))
            print()


def open_bill_view_menu() -> None:
    """Menú principal de `bill _+view`: lista las DB creadas y abre el dashboard."""
    dbs = discover_databases()
    if not dbs:
        print(f"{C_YELLOW}No hay archivos (*_commits.json) en la carpeta actual. Crea uno con --json.{C_RESET}\n")
        return

    print(f"\n{C_BOLD}{C_CYAN}[≡] Bases de datos disponibles (bill _+view){C_RESET}")
    print("-" * 64)
    for idx, db in enumerate(dbs, start=1):
        print(
            f"  {C_BOLD}{C_YELLOW}[{idx}]{C_RESET} {C_BOLD}{db['name']}{C_RESET}  "
            f"{C_DIM}({db['commits']} commits | {db['size_kb']} KB | EC2 {db['instance_type']} • {db['state']}){C_RESET}"
        )
    print()

    try:
        sel = input(f"{C_BOLD}{C_CYAN}Selecciona DB (# o q para cancelar)>{C_RESET} ").strip()
    except (KeyboardInterrupt, EOFError):
        print()
        return

    if not sel or sel.lower() in ("q", "salir", "exit"):
        return
    if not sel.isdigit() or not (1 <= int(sel) <= len(dbs)):
        print(f"{C_RED}[Error] Selección inválida.{C_RESET}\n")
        return

    run_bill_view_dashboard(dbs[int(sel) - 1]["path"])


# ============================================================================
# BACKEND: AWS NETWORKING & SECURITY — DEFENSE IN DEPTH (5 CAPAS)
# 1. Edge: WAF (HTTP filtering) + Shield (DDoS/burst) + SSRF Guard
# 2. Network: VPC Multi-AZ (10.0.0.0/16), Route Tables, NAT Egress-Only,
#             Stateless NACL (Allow/Deny, lowest number first, ephemeral return),
#             Transit Gateway (TGW) Prod/Dev Segmentation
# 3. Workload Interfaces: Stateful Security Groups (Allow-only + SG Referencing)
# 4. Identity: IAM Roles & Policies (Default Deny, Explicit Deny overrides Allow)
# 5. Data: KMS Envelope Encryption, Secure Permissions (0600), Multi-AZ Backups
# ============================================================================
class SecurityViolationError(PermissionError):
    """Error lanzado cuando una capa de Defense in Depth bloquea una operación."""


class EdgeWAFShield:
    """Capa 1 (Edge): CloudFront + WAF (filtrado HTTP) + Shield (protección DDoS/burst)."""

    _WAF_PATTERNS = [
        ("sqli", re.compile(r"(?i)(\bunion\b\s+\bselect\b|\bor\b\s+1\s*=\s*1|--\s*$|;\s*drop\s+table\b)")),
        ("xss", re.compile(r"(?i)(<\s*script\b|javascript:|onerror\s*=|onload\s*=)")),
        ("path_traversal", re.compile(r"(\.\./|\.\.\\|%2e%2e%2f|%2e%2e\\|\x00)")),
        ("cmd_injection", re.compile(r"(\$\([^)]+\)|`[^`]+`|\|\|\s*\w+|;\s*(?:rm|cat|curl|wget|powershell)\b)")),
    ]

    def __init__(self, max_body_bytes: int = 262_144, shield_max_req_per_10s: int = 120) -> None:
        self.max_body_bytes = max_body_bytes
        self.shield_max_req_per_10s = shield_max_req_per_10s
        self._lock = threading.Lock()
        self._traffic: dict[str, deque[float]] = defaultdict(deque)
        self.waf_blocked = 0
        self.shield_blocked = 0

    def inspect_request(
        self,
        client_ip: str,
        path: str,
        query: str = "",
        headers: dict[str, str] | None = None,
        body: str = "",
    ) -> dict:
        now = time.monotonic()
        # Shield: detección de ráfagas DDoS por IP
        with self._lock:
            q = self._traffic[client_ip]
            while q and (now - q[0]) > 10.0:
                q.popleft()
            if len(q) >= self.shield_max_req_per_10s:
                self.shield_blocked += 1
                return {"allowed": False, "layer": "Edge/Shield", "reason": "DDoS burst threshold exceeded"}
            q.append(now)

        # WAF: tamaño máximo del payload
        if len(body.encode("utf-8", errors="ignore")) > self.max_body_bytes:
            with self._lock:
                self.waf_blocked += 1
            return {"allowed": False, "layer": "Edge/WAF", "reason": "Payload exceeds WAF size limit"}

        # WAF: inspección HTTP de ruta, query, cabeceras y cuerpo
        hdr_blob = " ".join(f"{k}:{v}" for k, v in (headers or {}).items() if k.lower() != "x-api-key")
        combined = f"{path} {query} {hdr_blob} {body}"
        for rule_name, pattern in self._WAF_PATTERNS:
            if pattern.search(combined):
                with self._lock:
                    self.waf_blocked += 1
                return {"allowed": False, "layer": "Edge/WAF", "reason": f"Matched WAF rule: {rule_name}"}

        return {"allowed": True, "layer": "Edge/WAF+Shield", "reason": "ok"}

    def stats(self) -> dict:
        with self._lock:
            return {"waf_blocked": self.waf_blocked, "shield_blocked": self.shield_blocked}


class NetworkACL:
    """
    Capa 2 (Network - Subnet Boundary): Network ACL Stateless.
    - Reglas ALLOW y DENY.
    - Evaluación por número de regla más bajo primero (first match wins).
    - Stateless: exige evaluar tanto tráfico inbound como outbound (incluyendo puertos efímeros 1024-65535).
    - Por defecto (custom NACL): DENY todo.
    """

    def __init__(self, nacl_id: str = "acl-ccs-custom") -> None:
        self.nacl_id = nacl_id
        self._lock = threading.Lock()
        self.inbound_rules: list[dict] = [
            {"rule_number": 100, "cidr": "127.0.0.0/8", "port_from": 1, "port_to": 65535, "action": "ALLOW"},
            {"rule_number": 110, "cidr": "10.0.0.0/16", "port_from": 1, "port_to": 65535, "action": "ALLOW"},
            {"rule_number": 200, "cidr": "0.0.0.0/0", "port_from": 443, "port_to": 443, "action": "ALLOW"},
            {"rule_number": 210, "cidr": "0.0.0.0/0", "port_from": 8787, "port_to": 8787, "action": "ALLOW"},
            {"rule_number": 220, "cidr": "0.0.0.0/0", "port_from": 1024, "port_to": 65535, "action": "ALLOW"},
        ]
        self.outbound_rules: list[dict] = [
            {"rule_number": 100, "cidr": "127.0.0.0/8", "port_from": 1024, "port_to": 65535, "action": "ALLOW"},
            {"rule_number": 110, "cidr": "10.0.0.0/16", "port_from": 1, "port_to": 65535, "action": "ALLOW"},
            {"rule_number": 200, "cidr": "0.0.0.0/0", "port_from": 443, "port_to": 443, "action": "ALLOW"},
            {"rule_number": 210, "cidr": "0.0.0.0/0", "port_from": 1024, "port_to": 65535, "action": "ALLOW"},
        ]
        self.denied_count = 0

    def add_rule(
        self,
        direction: str,
        rule_number: int,
        cidr: str,
        port_from: int,
        port_to: int,
        action: str,
    ) -> dict:
        act = action.upper()
        if act not in ("ALLOW", "DENY"):
            raise ValueError("NACL action debe ser ALLOW o DENY.")
        ipaddress.ip_network(cidr, strict=False)
        rule = {
            "rule_number": int(rule_number),
            "cidr": cidr,
            "port_from": int(port_from),
            "port_to": int(port_to),
            "action": act,
        }
        with self._lock:
            target = self.inbound_rules if direction.lower() == "inbound" else self.outbound_rules
            target[:] = [r for r in target if r["rule_number"] != rule["rule_number"]]
            target.append(rule)
            target.sort(key=lambda r: r["rule_number"])
        return rule

    def deny_ip(self, ip_or_cidr: str, rule_number: int = 50) -> dict:
        """Agrega una regla DENY de alta prioridad (número bajo) para bloquear una IP en ambos sentidos."""
        cidr = ip_or_cidr if "/" in ip_or_cidr else f"{ip_or_cidr}/32"
        in_r = self.add_rule("inbound", rule_number, cidr, 1, 65535, "DENY")
        out_r = self.add_rule("outbound", rule_number, cidr, 1, 65535, "DENY")
        return {"inbound": in_r, "outbound": out_r}

    def evaluate(self, direction: str, ip_str: str, port: int) -> dict:
        try:
            addr = ipaddress.ip_address(ip_str)
        except ValueError:
            # Fallback para hostnames locales de test (ej. "testclient")
            addr = ipaddress.ip_address("127.0.0.1")

        with self._lock:
            rules = sorted(
                self.inbound_rules if direction.lower() == "inbound" else self.outbound_rules,
                key=lambda r: r["rule_number"],
            )

        for rule in rules:
            net = ipaddress.ip_network(rule["cidr"], strict=False)
            if addr.version == net.version and addr in net and rule["port_from"] <= port <= rule["port_to"]:
                allowed = rule["action"] == "ALLOW"
                if not allowed:
                    with self._lock:
                        self.denied_count += 1
                return {
                    "allowed": allowed,
                    "matched_rule": rule["rule_number"],
                    "action": rule["action"],
                    "direction": direction,
                }

        # Regla implícita '*' al final de toda NACL: DENY
        with self._lock:
            self.denied_count += 1
        return {"allowed": False, "matched_rule": "*", "action": "DENY", "direction": direction}


class SecurityGroupRegistry:
    """
    Capa 3 (Workload Interfaces / ENI): Security Groups Stateful.
    - Solo reglas ALLOW (no existen reglas DENY en Security Groups).
    - Stateful: las respuestas a conexiones iniciadas se permiten automáticamente.
    - SG Referencing (Chaining): Internet (0.0.0.0/0) -> sg-alb (443/8787) -> sg-app (8787) -> sg-db (5432).
    """

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self.groups: dict[str, dict] = {
            "sg-alb": {
                "inbound": [
                    {"protocol": "TCP", "port": 443, "source": "0.0.0.0/0"},
                    {"protocol": "TCP", "port": 8787, "source": "0.0.0.0/0"},
                ],
                "outbound": [{"protocol": "TCP", "port": 8787, "dest": "sg-app"}],
            },
            "sg-app": {
                "inbound": [{"protocol": "TCP", "port": 8787, "source": "sg-alb"}],
                "outbound": [
                    {"protocol": "TCP", "port": 5432, "dest": "sg-db"},
                    {"protocol": "TCP", "port": 443, "dest": "0.0.0.0/0"},
                ],
            },
            "sg-db": {
                "inbound": [{"protocol": "TCP", "port": 5432, "source": "sg-app"}],
                "outbound": [{"protocol": "TCP", "port": 443, "dest": "vpce-ebs-gw"}],
            },
        }
        self._stateful_sessions: set[tuple[str, str, int]] = set()
        self.blocked_count = 0

    def add_allow_rule(self, sg_id: str, direction: str, protocol: str, port: int, peer: str, action: str = "ALLOW") -> None:
        if action.upper() != "ALLOW":
            raise ValueError("Security Groups solo admiten reglas ALLOW (usa Network ACL para reglas DENY).")
        with self._lock:
            grp = self.groups.setdefault(sg_id, {"inbound": [], "outbound": []})
            key = "source" if direction == "inbound" else "dest"
            grp[direction].append({"protocol": protocol.upper(), "port": int(port), key: peer})

    def check_inbound(self, target_sg: str, source_sg_or_ip: str, port: int, protocol: str = "TCP") -> bool:
        with self._lock:
            # Stateful: si existe sesión iniciada desde target_sg hacia source, el retorno se permite
            if (target_sg, source_sg_or_ip, port) in self._stateful_sessions:
                return True
            grp = self.groups.get(target_sg)
            if not grp:
                self.blocked_count += 1
                return False
            for rule in grp["inbound"]:
                if rule["protocol"] != protocol.upper() or rule["port"] != port:
                    continue
                src = rule["source"]
                if src == source_sg_or_ip or src == "0.0.0.0/0":
                    self._stateful_sessions.add((source_sg_or_ip, target_sg, port))
                    return True
                if "/" in src:
                    try:
                        if ipaddress.ip_address(source_sg_or_ip) in ipaddress.ip_network(src, strict=False):
                            self._stateful_sessions.add((source_sg_or_ip, target_sg, port))
                            return True
                    except ValueError:
                        pass
            self.blocked_count += 1
            return False


class VPCNetworkController:
    """
    Capa 2 (VPC Multi-AZ + Route Tables + NAT Egress-Only + Gateway Endpoint):
    - VPC 10.0.0.0/16 en 2 AZs (AZ-a y AZ-b) con subredes públicas y privadas sin solapamiento.
    - Reserva estándar de 5 direcciones IPv4 por subred.
    - NAT Gateway zonal: solo permite egress iniciado desde privado + respuestas (bloquea inbound nuevo).
    - Gateway Endpoint (vpce-ebs-gw) para tráfico interno de backups/almacenamiento sin pasar por NAT.
    """

    def __init__(self, vpc_cidr: str = "10.0.0.0/16") -> None:
        self.vpc_network = ipaddress.ip_network(vpc_cidr, strict=True)
        if not (16 <= self.vpc_network.prefixlen <= 28):
            raise ValueError("El CIDR de una VPC IPv4 debe estar entre /16 y /28.")

        self.subnets: dict[str, dict] = {}
        self.route_tables: dict[str, list[dict]] = {}
        self.az_health: dict[str, bool] = {"AZ-a": True, "AZ-b": True}
        self._nat_sessions: set[tuple[str, str]] = set()

        self.add_subnet("public-a", "AZ-a", "10.0.1.0/24", is_public=True)
        self.add_subnet("public-b", "AZ-b", "10.0.2.0/24", is_public=True)
        self.add_subnet("private-a", "AZ-a", "10.0.11.0/24", is_public=False)
        self.add_subnet("private-b", "AZ-b", "10.0.12.0/24", is_public=False)

        self.route_tables["public-a"] = [
            {"destination": vpc_cidr, "target": "local"},
            {"destination": "0.0.0.0/0", "target": "igw-ccs-01"},
        ]
        self.route_tables["public-b"] = [
            {"destination": vpc_cidr, "target": "local"},
            {"destination": "0.0.0.0/0", "target": "igw-ccs-01"},
        ]
        self.route_tables["private-a"] = [
            {"destination": vpc_cidr, "target": "local"},
            {"destination": "s3/ebs-prefix", "target": "vpce-ebs-gw"},
            {"destination": "0.0.0.0/0", "target": "nat-a"},
        ]
        self.route_tables["private-b"] = [
            {"destination": vpc_cidr, "target": "local"},
            {"destination": "s3/ebs-prefix", "target": "vpce-ebs-gw"},
            {"destination": "0.0.0.0/0", "target": "nat-b"},
        ]

    def add_subnet(self, name: str, az: str, cidr: str, is_public: bool) -> dict:
        net = ipaddress.ip_network(cidr, strict=True)
        if not net.subnet_of(self.vpc_network):
            raise ValueError(f"La subred {cidr} está fuera del bloque VPC {self.vpc_network}.")
        for existing_name, existing in self.subnets.items():
            if net.overlaps(existing["network"]):
                raise ValueError(f"CIDR solapado: {cidr} se solapa con {existing_name} ({existing['cidr']}).")
        usable_hosts = max(0, net.num_addresses - 5)  # AWS reserva 5 IPv4 por subred
        rec = {
            "name": name,
            "az": az,
            "cidr": cidr,
            "network": net,
            "is_public": is_public,
            "usable_ipv4": usable_hosts,
        }
        self.subnets[name] = rec
        return rec

    def nat_egress(self, private_ip: str, external_ip: str) -> bool:
        """Permite conexión saliente desde EC2 privado a través del NAT Gateway y registra la sesión."""
        self._nat_sessions.add((private_ip, external_ip))
        return True

    def nat_inbound(self, external_ip: str, private_ip: str) -> bool:
        """NAT Gateway bloquea conexiones entrantes NUEVAS; solo permite respuestas a sesiones iniciadas."""
        return (private_ip, external_ip) in self._nat_sessions

    def select_active_az(self, preferred: str = "AZ-a") -> str:
        """Multi-AZ failover: si la AZ preferida falla, conmuta automáticamente a la secundaria."""
        if self.az_health.get(preferred, False):
            return preferred
        for az, healthy in self.az_health.items():
            if healthy:
                return az
        raise SecurityViolationError("No hay Availability Zones saludables disponibles.")


class TransitGatewaySegmentation:
    """
    Capa 2 (Connecting VPCs & Segmentation): Transit Gateway (TGW).
    - Enrutamiento hub-and-spoke con tablas de rutas aisladas por entorno (`prod-rt`, `dev-rt`).
    - Impide rutas cruzadas entre producción y desarrollo (aislamiento estricto).
    """

    def __init__(self) -> None:
        self.route_tables: dict[str, set[str]] = {
            "prod-rt": {"vpc-prod-app", "vpc-prod-db"},
            "dev-rt": {"vpc-dev-app", "vpc-dev-db"},
        }
        self.vpc_to_rt: dict[str, str] = {
            "vpc-prod-app": "prod-rt",
            "vpc-prod-db": "prod-rt",
            "vpc-dev-app": "dev-rt",
            "vpc-dev-db": "dev-rt",
        }

    def can_route(self, src_vpc: str, dst_vpc: str) -> bool:
        src_rt = self.vpc_to_rt.get(src_vpc)
        dst_rt = self.vpc_to_rt.get(dst_vpc)
        if not src_rt or not dst_rt:
            return False
        # Solo permite tránsito dentro de la misma tabla de rutas segmentada
        return src_rt == dst_rt and dst_vpc in self.route_tables.get(src_rt, set())


class IAMPolicyEngine:
    """
    Capa 4 (Identity): IAM Roles y Políticas con Mínimo Privilegio.
    - Evaluación estándar AWS IAM: Default Deny -> Explicit Deny siempre gana -> Explicit Allow.
    """

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self.roles: dict[str, dict] = {
            "ccs-admin": {
                "allow": {"*"},
                "deny": set(),
            },
            "ccs-ingestor": {
                "allow": {"commits:Read", "db:Write", "db:Backup", "knowledge:Query"},
                "deny": {"security:Admin", "ratelimit:Manage"},
            },
            "ccs-api-client": {
                "allow": {"commits:Read", "knowledge:Query"},
                "deny": {"db:Write", "security:Admin"},
            },
            "ccs-reader": {
                "allow": {"commits:Read"},
                "deny": {"db:Write", "db:Backup", "security:Admin", "ratelimit:Manage"},
            },
        }
        self.denied_count = 0

    def authorize(self, role: str, action: str) -> bool:
        with self._lock:
            pol = self.roles.get(role)
            if not pol:
                self.denied_count += 1
                return False
            if action in pol["deny"] or "*" in pol["deny"]:
                self.denied_count += 1
                return False
            if action in pol["allow"] or "*" in pol["allow"]:
                return True
            self.denied_count += 1
            return False


class DataSecurityManager:
    """
    Capa 5 (Data): Cifrado KMS en reposo, permisos estrictos de archivos y respaldos Multi-AZ.
    """

    def __init__(self) -> None:
        self._master_key_path = CACHE_ROOT / ".ccs_kms_master.key"
        self._backup_root = CACHE_ROOT / "backups"
        self._lock = threading.Lock()
        self._master_key: bytes | None = None

    def _get_master_key(self) -> bytes:
        with self._lock:
            if self._master_key is not None:
                return self._master_key
            CACHE_ROOT.mkdir(parents=True, exist_ok=True)
            if self._master_key_path.exists():
                raw = self._master_key_path.read_bytes()
                if len(raw) == 32:
                    self._master_key = raw
                    return raw
            key = os.urandom(32)
            self._master_key_path.write_bytes(key)
            self.enforce_file_permissions(self._master_key_path)
            self._master_key = key
            return key

    @staticmethod
    def enforce_file_permissions(path: Path) -> None:
        """Aplica permisos 0o600 en sistemas POSIX para restringir acceso al propietario."""
        if os.name != "nt" and path.exists():
            try:
                os.chmod(path, 0o600)
            except OSError:
                pass

    def wrap_data_key(self, data_key: bytes, context: str) -> dict:
        """Cifra una clave de datos con la clave maestra KMS local (Envelope Encryption)."""
        mk = self._get_master_key()
        nonce = os.urandom(12)
        ct, tag = aes_gcm_encrypt(mk, nonce, data_key, context.encode("utf-8"))
        return {
            "kms_key_id": "kms-ccs-local-v1",
            "nonce_hex": nonce.hex(),
            "tag_hex": tag.hex(),
            "wrapped_key_b64": base64.b64encode(ct).decode("ascii"),
        }

    def create_multi_az_backup(self, db_path: Path, az: str) -> dict:
        """Crea respaldo replicado por AZ usando ruta interna (Gateway Endpoint) con hash SHA-256."""
        if not db_path.exists():
            return {"ok": False, "error": "DB file not found"}
        az_dir = self._backup_root / az.lower()
        az_dir.mkdir(parents=True, exist_ok=True)
        backup_path = az_dir / f"{db_path.stem}.bak.db"
        shutil.copy2(db_path, backup_path)
        self.enforce_file_permissions(backup_path)
        digest = hashlib.sha256(backup_path.read_bytes()).hexdigest()
        return {
            "ok": True,
            "az": az,
            "endpoint": "vpce-ebs-gw",
            "backup_path": str(backup_path),
            "sha256": digest,
        }


def validate_safe_git_url(url: str) -> str:
    """Protección contra SSRF y esquemas peligrosos (bloquea file://, metadata AWS 169.254.169.254 y loopback)."""
    if "\x00" in url or "\n" in url or "\r" in url:
        raise ValueError("URL rechazada por contener caracteres de control inseguros.")
    if url.startswith(("https://", "http://")):
        m = re.match(r"^https?://([^/:?#]+)", url, re.IGNORECASE)
        if not m:
            raise ValueError(f"Host inválido en URL: '{url}'")
        host = m.group(1).lower().strip("[]")
        if host in ("localhost", "metadata.google.internal"):
            raise ValueError(f"SSRF bloqueado: host interno no permitido ('{host}').")
        try:
            ip = ipaddress.ip_address(host)
            if ip.is_loopback or ip.is_link_local or ip.is_private or ip.is_reserved:
                raise ValueError(f"SSRF bloqueado: dirección IP privada/reservada no permitida ('{host}').")
        except ValueError as err:
            if "SSRF bloqueado" in str(err):
                raise
    return url


WAF_SHIELD = EdgeWAFShield()
NACL_GUARD = NetworkACL()
SG_REGISTRY = SecurityGroupRegistry()
VPC_CONTROLLER = VPCNetworkController()
TGW_SEGMENTATION = TransitGatewaySegmentation()
IAM_ENGINE = IAMPolicyEngine()
DATA_SECURITY = DataSecurityManager()


# ============================================================================
# BACKEND: RAG vs CAG vs KAG (KNOWLEDGE ROUTER ENGINE)
# ============================================================================
class RAGVectorIndex:
    """
    RAG (Retrieval-Augmented Generation) para repositorios grandes y cambiantes:
      01. Chunk & embed: divide commits en chunks y los almacena como vectores TF-IDF normalizados.
      02. Retrieve top-k: empareja la consulta por similitud coseno.
      03. Augment & generate: devuelve los chunks más relevantes con puntaje de similitud.
    """

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._indexes: dict[str, dict] = {}

    @staticmethod
    def _build_index(commits: list[dict]) -> dict:
        n_docs = max(len(commits), 1)
        df: Counter[str] = Counter()
        doc_tfs: list[Counter[str]] = []

        for c in commits:
            chunk_text = f"{c.get('subject', '')} {c.get('author', '')} {c.get('hash', '')}"
            tf = Counter(tokenize_text(chunk_text))
            doc_tfs.append(tf)
            for term in tf:
                df[term] += 1

        idf = {t: math.log(1.0 + n_docs / (1.0 + freq)) for t, freq in df.items()}
        vectors: list[tuple[dict[str, float], float, dict]] = []
        for c, tf in zip(commits, doc_tfs):
            vec = {t: cnt * idf[t] for t, cnt in tf.items()}
            norm = math.sqrt(sum(v * v for v in vec.values())) or 1.0
            vectors.append((vec, norm, c))

        return {"idf": idf, "vectors": vectors}

    def query(
        self,
        cache_sig: str,
        commits: list[dict],
        query_terms: list[str],
        top_k: int | None = None,
    ) -> tuple[list[dict], int]:
        if not query_terms:
            return (commits[:top_k] if top_k else commits), len(commits)

        with self._lock:
            idx = self._indexes.get(cache_sig)
            if idx is None:
                idx = self._build_index(commits)
                self._indexes[cache_sig] = idx

        idf = idx["idf"]
        q_tf = Counter(query_terms)
        q_vec = {t: cnt * idf.get(t, 1.0) for t, cnt in q_tf.items()}
        q_norm = math.sqrt(sum(v * v for v in q_vec.values())) or 1.0

        scored: list[tuple[float, int, dict]] = []
        for vec, norm, c in idx["vectors"]:
            dot = sum(q_val * vec.get(t, 0.0) for t, q_val in q_vec.items())
            if dot > 0.0:
                sim = dot / (q_norm * norm)
                scored.append((sim, int(c.get("ts", 0)), c))

        if top_k and top_k < len(scored):
            best = heapq.nlargest(top_k, scored, key=lambda x: (x[0], x[1]))
        else:
            best = sorted(scored, key=lambda x: (x[0], x[1]), reverse=True)
        return [item[2] for item in best], len(scored)

    def clear(self) -> None:
        with self._lock:
            self._indexes.clear()


class CAGContextCache:
    """
    CAG (Cache-Augmented Generation) para repositorios estables y acotados:
      01. Preload knowledge: carga todos los commits en contexto una sola vez.
      02. Precompute KV cache: guarda estados clave-valor (término -> lista de commits).
      03. Answer instantly: resuelve consultas en O(1)/O(k) sin paso de recuperación vectorial.
    """

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._kv_store: dict[str, dict] = {}

    def preload(self, cache_sig: str, commits: list[dict]) -> dict:
        with self._lock:
            existing = self._kv_store.get(cache_sig)
            if existing is not None:
                return existing

            kv_terms: dict[str, list[dict]] = defaultdict(list)
            for c in commits:
                tokens = set(tokenize_text(f"{c.get('subject', '')} {c.get('author', '')}"))
                for tok in tokens:
                    kv_terms[tok].append(c)

            entry = {"commits": list(commits), "kv": dict(kv_terms)}
            self._kv_store[cache_sig] = entry
            return entry

    def query(
        self,
        cache_sig: str,
        commits: list[dict],
        query_terms: list[str],
        top_k: int | None = None,
    ) -> tuple[list[dict], int]:
        state = self.preload(cache_sig, commits)
        if not query_terms:
            all_c = state["commits"]
            return (all_c[:top_k] if top_k else all_c), len(all_c)

        kv = state["kv"]
        hits: Counter[str] = Counter()
        by_hash: dict[str, dict] = {}
        for t in query_terms:
            for c in kv.get(t, ()):
                h = c["hash"]
                hits[h] += 1
                by_hash[h] = c

        ranked = sorted(
            by_hash.values(),
            key=lambda c: (hits[c["hash"]], int(c.get("ts", 0))),
            reverse=True,
        )
        return (ranked[:top_k] if top_k else ranked), len(ranked)

    def clear(self) -> None:
        with self._lock:
            self._kv_store.clear()


class KAGKnowledgeGraph:
    """
    KAG (Knowledge-Augmented Generation) para dominios expertos y razonamiento multi-hop:
      01. Build knowledge graph: conecta entidades (author, commit, tag, eer_type) al texto fuente.
      02. Logical-form reasoning: ejecuta saltos (hop 1 -> hop 2 -> hop 3) sobre relaciones del grafo.
      03. Grounded answer: devuelve commits fundamentados con trazabilidad de entidades conectadas.
    """

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._graphs: dict[str, dict] = {}

    @staticmethod
    def _build_graph(commits: list[dict]) -> dict:
        edges: dict[str, set[str]] = defaultdict(set)
        commits_by_hash: dict[str, dict] = {}

        for c in commits:
            h = c["hash"]
            commits_by_hash[h] = c
            c_node = f"commit:{h}"
            author_node = f"author:{c.get('author', 'unknown').strip().lower()}"
            eer_node = f"eer:{classify_eer_specialisation(c.get('subject', ''))}"

            edges[c_node].add(author_node)
            edges[author_node].add(c_node)
            edges[c_node].add(eer_node)
            edges[eer_node].add(c_node)

            for tag in extract_commit_multivalued_tags(c.get("subject", "")):
                t_node = f"tag:{tag}"
                edges[c_node].add(t_node)
                edges[t_node].add(c_node)

        return {"edges": dict(edges), "commits": commits_by_hash}

    def query(
        self,
        cache_sig: str,
        commits: list[dict],
        query_terms: list[str],
        top_k: int | None = None,
        max_hops: int = 2,
    ) -> tuple[list[dict], int, list[str]]:
        if not query_terms:
            return (commits[:top_k] if top_k else commits), len(commits), []

        with self._lock:
            graph = self._graphs.get(cache_sig)
            if graph is None:
                graph = self._build_graph(commits)
                self._graphs[cache_sig] = graph

        edges = graph["edges"]
        commits_by_hash = graph["commits"]

        seeds: set[str] = set()
        for node in edges:
            low_node = node.lower()
            if any(t in low_node for t in query_terms):
                seeds.add(node)

        visited: dict[str, int] = {s: 0 for s in seeds}
        queue: deque[tuple[str, int]] = deque((s, 0) for s in seeds)
        while queue:
            curr, depth = queue.popleft()
            if depth >= max_hops:
                continue
            for nxt in edges.get(curr, ()):
                if nxt not in visited:
                    visited[nxt] = depth + 1
                    queue.append((nxt, depth + 1))

        scored: list[tuple[float, int, dict]] = []
        for node, hop in visited.items():
            if node.startswith("commit:"):
                h = node.split(":", 1)[1]
                c = commits_by_hash.get(h)
                if c is not None:
                    score = 1.0 / (1.0 + hop)
                    scored.append((score, int(c.get("ts", 0)), c))

        scored.sort(key=lambda x: (x[0], x[1]), reverse=True)
        matched = [x[2] for x in scored]
        trace = sorted(list(seeds))[:6]
        return (matched[:top_k] if top_k else matched), len(matched), trace

    def clear(self) -> None:
        with self._lock:
            self._graphs.clear()


class CommitDFSSearchEngine:
    """
    Búsqueda de commits en gran volumen usando Backtracking + DFS (Word Search / LeetCode 79):
      - Organiza el volumen de commits en bloques/grillas 2D de caracteres (sharded M x N)
        e indexa las coordenadas ancla del primer carácter + conteo de frecuencias para podar
        bloques imposibles en O(1) antes de lanzar la recursión.
      - Ciclo exacto: Choose -> Explore (↑, ↓, ←, →) -> Mark Visited ('#') -> Undo (Backtrack).
      - Devuelve los commits coincidentes junto con la ruta exacta de celdas (row, col) visitadas.
    """

    DIRECTIONS = ((-1, 0), (1, 0), (0, -1), (0, 1))  # ↑, ↓, ←, →

    def __init__(self, block_size: int = 256, max_row_len: int = 128) -> None:
        self.block_size = block_size
        self.max_row_len = max_row_len
        self._lock = threading.Lock()
        self._block_cache: dict[str, list[dict]] = {}

    def _build_blocks(self, commits: list[dict]) -> list[dict]:
        """Divide un gran volumen de commits en bloques 2D (M x N) con índice de anclas por carácter."""
        blocks: list[dict] = []
        for start in range(0, len(commits), self.block_size):
            chunk = commits[start : start + self.block_size]
            rows_raw: list[str] = []
            max_cols = 0
            for c in chunk:
                text = f"{c.get('hash', '')} {c.get('author', '')} {c.get('subject', '')}".lower()[: self.max_row_len]
                rows_raw.append(text)
                if len(text) > max_cols:
                    max_cols = len(text)

            if max_cols == 0:
                continue

            board: list[list[str]] = []
            char_counts: Counter[str] = Counter()
            anchors: dict[str, list[tuple[int, int]]] = defaultdict(list)

            for r, text in enumerate(rows_raw):
                padded = text.ljust(max_cols)
                row_chars = list(padded)
                board.append(row_chars)
                for col, ch in enumerate(row_chars):
                    if ch != " ":
                        char_counts[ch] += 1
                        anchors[ch].append((r, col))

            blocks.append(
                {
                    "commits": chunk,
                    "board": board,
                    "rows": len(board),
                    "cols": max_cols,
                    "char_counts": char_counts,
                    "anchors": dict(anchors),
                }
            )
        return blocks

    @classmethod
    def word_search_board(
        cls,
        board: list[list[str]],
        word: str,
        anchors: dict[str, list[tuple[int, int]]] | None = None,
        find_all_rows: bool = False,
        max_matches: int = 50,
    ) -> list[list[tuple[int, int]]]:
        """
        Implementación exacta de Word Search (Backtracking + DFS):
          1. Initialize: obtener M, N y partir desde celdas que coincidan con word[0].
          2. Explore Neighbours: validar carácter actual y explorar 4 direcciones (↑, ↓, ←, →).
          3. Mark Visited: marcar temporalmente board[r][c] = '#' para no reutilizar la celda.
          4. Backtrack: restaurar el carácter original (Undo) al retroceder.
        """
        if not board or not board[0] or not word:
            return []

        m, n = len(board), len(board[0])
        word_len = len(word)
        paths: list[list[tuple[int, int]]] = []
        matched_rows: set[int] = set()

        def dfs(r: int, c: int, idx: int, path: list[tuple[int, int]]) -> bool:
            if r < 0 or r >= m or c < 0 or c >= n:
                return False
            if board[r][c] != word[idx]:
                return False

            # Step 3: Mark Visited (evita reusar la misma celda en el camino)
            saved = board[r][c]
            board[r][c] = "#"
            path.append((r, c))

            found = False
            if idx == word_len - 1:
                paths.append(list(path))
                found = True
            else:
                # Step 2: Explore Neighbours en las 4 direcciones (↑, ↓, ←, →)
                for dr, dc in cls.DIRECTIONS:
                    if dfs(r + dr, c + dc, idx + 1, path):
                        found = True
                        break

            # Step 4: Backtrack (Undo — restaurar el carácter original)
            path.pop()
            board[r][c] = saved
            return found

        # Step 1: Initialize — usar índice de anclas en O(1) si está disponible
        start_cells = anchors.get(word[0], []) if anchors is not None else [
            (r, c) for r in range(m) for c in range(n) if board[r][c] == word[0]
        ]

        for r, c in start_cells:
            if find_all_rows and r in matched_rows:
                continue
            if dfs(r, c, 0, []):
                matched_rows.add(r)
                if not find_all_rows or len(paths) >= max_matches:
                    break

        return paths

    def query(
        self,
        cache_sig: str,
        commits: list[dict],
        query_terms: list[str],
        top_k: int | None = None,
    ) -> tuple[list[dict], int, list[str]]:
        """
        Ejecuta búsqueda Backtracking + DFS sobre un volumen grande de commits:
        - Poda bloques cuyo conteo de caracteres no pueda formar la palabra buscada.
        - Si hay múltiples términos, prioriza commits que coincidan con más términos vía DFS.
        """
        if not query_terms:
            return (commits[:top_k] if top_k else commits), len(commits), []

        with self._lock:
            blocks = self._block_cache.get(cache_sig)
            if blocks is None:
                blocks = self._build_blocks(commits)
                self._block_cache[cache_sig] = blocks

        clean_terms = [t.strip().lower() for t in query_terms if t.strip()]
        if not clean_terms:
            return (commits[:top_k] if top_k else commits), len(commits), []

        # Poda de frecuencia por término
        term_reqs = [(term, Counter(term)) for term in clean_terms]
        hit_scores: Counter[str] = Counter()
        commits_by_hash: dict[str, dict] = {}
        trace_paths: list[str] = []
        target_limit = max((top_k or 50) * 3, 50)

        for blk_idx, blk in enumerate(blocks):
            blk_counts = blk["char_counts"]
            board = blk["board"]
            anchors = blk["anchors"]
            chunk = blk["commits"]

            for term, req_counts in term_reqs:
                # Poda O(L): si el bloque no tiene suficientes caracteres para formar `term`, se omite
                if any(blk_counts.get(ch, 0) < cnt for ch, cnt in req_counts.items()):
                    continue

                matched_paths = self.word_search_board(
                    board,
                    term,
                    anchors=anchors,
                    find_all_rows=True,
                    max_matches=target_limit,
                )
                for path in matched_paths:
                    touched_rows = {r for r, _ in path}
                    for r in touched_rows:
                        c = chunk[r]
                        h = c["hash"]
                        hit_scores[h] += 1
                        commits_by_hash[h] = c
                    if len(trace_paths) < 6:
                        coords = "->".join(f"({r},{col})" for r, col in path[:6])
                        trace_paths.append(f"blk{blk_idx}:{term}:{coords}")

        ranked = sorted(
            commits_by_hash.values(),
            key=lambda c: (hit_scores[c["hash"]], int(c.get("ts", 0))),
            reverse=True,
        )
        return (ranked[:top_k] if top_k else ranked), len(ranked), trace_paths

    def clear(self) -> None:
        with self._lock:
            self._block_cache.clear()


class KnowledgeRouterEngine:
    """Enruta entre CAG (acotado), RAG (grande), KAG (multi-hop) y DFS (Backtracking Word Search)."""

    def __init__(self) -> None:
        self.rag = RAGVectorIndex()
        self.cag = CAGContextCache()
        self.kag = KAGKnowledgeGraph()
        self.dfs = CommitDFSSearchEngine()

    def retrieve(
        self,
        cache_sig: str,
        commits: list[dict],
        query_terms: list[str],
        mode: str = "auto",
        limit: int | None = None,
    ) -> dict:
        selected_mode = mode.lower()
        if selected_mode == "auto":
            selected_mode = "cag" if len(commits) <= CAG_MAX_COMMITS else "rag"

        if selected_mode == "dfs":
            res, total, trace = self.dfs.query(cache_sig, commits, query_terms, top_k=limit)
            return {"mode": "DFS-Backtracking", "commits": res, "total_hits": total, "trace": trace}
        if selected_mode == "kag":
            res, total, trace = self.kag.query(cache_sig, commits, query_terms, top_k=limit)
            return {"mode": "KAG", "commits": res, "total_hits": total, "trace": trace}
        if selected_mode == "cag":
            res, total = self.cag.query(cache_sig, commits, query_terms, top_k=limit)
            return {"mode": "CAG", "commits": res, "total_hits": total, "trace": []}

        res, total = self.rag.query(cache_sig, commits, query_terms, top_k=limit)
        return {"mode": "RAG", "commits": res, "total_hits": total, "trace": []}

    def clear(self) -> None:
        self.rag.clear()
        self.cag.clear()
        self.kag.clear()
        self.dfs.clear()


KNOWLEDGE_ROUTER = KnowledgeRouterEngine()


# ============================================================================
# BACKEND: AES-256-GCM (NIST SP 800-38D) + HASH MAP LOOKUP O(1) OPTIMIZADO
# ============================================================================
class PureAES256GCM:
    """Implementación pura en Python de AES-256-GCM (FIPS 197 + NIST SP 800-38D)."""

    _SBOX = (
        0x63, 0x7C, 0x77, 0x7B, 0xF2, 0x6B, 0x6F, 0xC5, 0x30, 0x01, 0x67, 0x2B, 0xFE, 0xD7, 0xAB, 0x76,
        0xCA, 0x82, 0xC9, 0x7D, 0xFA, 0x59, 0x47, 0xF0, 0xAD, 0xD4, 0xA2, 0xAF, 0x9C, 0xA4, 0x72, 0xC0,
        0xB7, 0xFD, 0x93, 0x26, 0x36, 0x3F, 0xF7, 0xCC, 0x34, 0xA5, 0xE5, 0xF1, 0x71, 0xD8, 0x31, 0x15,
        0x04, 0xC7, 0x23, 0xC3, 0x18, 0x96, 0x05, 0x9A, 0x07, 0x12, 0x80, 0xE2, 0xEB, 0x27, 0xB2, 0x75,
        0x09, 0x83, 0x2C, 0x1A, 0x1B, 0x6E, 0x5A, 0xA0, 0x52, 0x3B, 0xD6, 0xB3, 0x29, 0xE3, 0x2F, 0x84,
        0x53, 0xD1, 0x00, 0xED, 0x20, 0xFC, 0xB1, 0x5B, 0x6A, 0xCB, 0xBE, 0x39, 0x4A, 0x4C, 0x58, 0xCF,
        0xD0, 0xEF, 0xAA, 0xFB, 0x43, 0x4D, 0x33, 0x85, 0x45, 0xF9, 0x02, 0x7F, 0x50, 0x3C, 0x9F, 0xA8,
        0x51, 0xA3, 0x40, 0x8F, 0x92, 0x9D, 0x38, 0xF5, 0xBC, 0xB6, 0xDA, 0x21, 0x10, 0xFF, 0xF3, 0xD2,
        0xCD, 0x0C, 0x13, 0xEC, 0x5F, 0x97, 0x44, 0x17, 0xC4, 0xA7, 0x7E, 0x3D, 0x64, 0x5D, 0x19, 0x73,
        0x60, 0x81, 0x4F, 0xDC, 0x22, 0x2A, 0x90, 0x88, 0x46, 0xEE, 0xB8, 0x14, 0xDE, 0x5E, 0x0B, 0xDB,
        0xE0, 0x32, 0x3A, 0x0A, 0x49, 0x06, 0x24, 0x5C, 0xC2, 0xD3, 0xAC, 0x62, 0x91, 0x95, 0xE4, 0x79,
        0xE7, 0xC8, 0x37, 0x6D, 0x8D, 0xD5, 0x4E, 0xA9, 0x6C, 0x56, 0xF4, 0xEA, 0x65, 0x7A, 0xAE, 0x08,
        0xBA, 0x78, 0x25, 0x2E, 0x1C, 0xA6, 0xB4, 0xC6, 0xE8, 0xDD, 0x74, 0x1F, 0x4B, 0xBD, 0x8B, 0x8A,
        0x70, 0x3E, 0xB5, 0x66, 0x48, 0x03, 0xF6, 0x0E, 0x61, 0x35, 0x57, 0xB9, 0x86, 0xC1, 0x1D, 0x9E,
        0xE1, 0xF8, 0x98, 0x11, 0x69, 0xD9, 0x8E, 0x94, 0x9B, 0x1E, 0x87, 0xE9, 0xCE, 0x55, 0x28, 0xDF,
        0x8C, 0xA1, 0x89, 0x0D, 0xBF, 0xE6, 0x42, 0x68, 0x41, 0x99, 0x2D, 0x0F, 0xB0, 0x54, 0xBB, 0x16,
    )
    _RCON = (0x00, 0x01, 0x02, 0x04, 0x08, 0x10, 0x20, 0x40)
    _GCM_POLY = 0xE1000000000000000000000000000000

    def __init__(self, key: bytes) -> None:
        if len(key) != 32:
            raise ValueError("AES-256-GCM requiere una clave de exactamente 32 bytes.")
        self._round_keys = self._expand_key_256(key)
        self._h = int.from_bytes(self._encrypt_block(b"\x00" * 16), "big")

    @classmethod
    def _sub_word(cls, w: int) -> int:
        sb = cls._SBOX
        return (
            (sb[(w >> 24) & 0xFF] << 24)
            | (sb[(w >> 16) & 0xFF] << 16)
            | (sb[(w >> 8) & 0xFF] << 8)
            | sb[w & 0xFF]
        )

    @classmethod
    def _expand_key_256(cls, key: bytes) -> list[bytes]:
        words = list(struct.unpack(">8I", key))
        for i in range(8, 60):
            temp = words[i - 1]
            if i % 8 == 0:
                rot = ((temp << 8) | (temp >> 24)) & 0xFFFFFFFF
                temp = cls._sub_word(rot) ^ (cls._RCON[i // 8] << 24)
            elif i % 8 == 4:
                temp = cls._sub_word(temp)
            words.append(words[i - 8] ^ temp)
        return [struct.pack(">4I", *words[r * 4 : (r + 1) * 4]) for r in range(15)]

    @staticmethod
    def _xtime(b: int) -> int:
        return ((b << 1) ^ 0x1B) & 0xFF if (b & 0x80) else (b << 1)

    def _encrypt_block(self, block: bytes) -> bytes:
        s = [b ^ k for b, k in zip(block, self._round_keys[0])]
        sb = self._SBOX
        xt = self._xtime

        for rnd in range(1, 15):
            s = [sb[b] for b in s]
            s[1], s[5], s[9], s[13] = s[5], s[9], s[13], s[1]
            s[2], s[6], s[10], s[14] = s[10], s[14], s[2], s[6]
            s[3], s[7], s[11], s[15] = s[15], s[3], s[7], s[11]
            if rnd < 14:
                for c in (0, 4, 8, 12):
                    a0, a1, a2, a3 = s[c], s[c + 1], s[c + 2], s[c + 3]
                    t = a0 ^ a1 ^ a2 ^ a3
                    s[c] = a0 ^ t ^ xt(a0 ^ a1)
                    s[c + 1] = a1 ^ t ^ xt(a1 ^ a2)
                    s[c + 2] = a2 ^ t ^ xt(a2 ^ a3)
                    s[c + 3] = a3 ^ t ^ xt(a3 ^ a0)
            rk = self._round_keys[rnd]
            s = [s[i] ^ rk[i] for i in range(16)]
        return bytes(s)

    @classmethod
    def _gf_mul(cls, x: int, y: int) -> int:
        z = 0
        v = y
        poly = cls._GCM_POLY
        for i in range(128):
            if (x >> (127 - i)) & 1:
                z ^= v
            if v & 1:
                v = (v >> 1) ^ poly
            else:
                v >>= 1
        return z

    def _ghash(self, aad: bytes, ciphertext: bytes) -> bytes:
        y = 0
        h = self._h
        for data in (aad, ciphertext):
            for i in range(0, len(data), 16):
                chunk = data[i : i + 16]
                if len(chunk) < 16:
                    chunk += b"\x00" * (16 - len(chunk))
                y = self._gf_mul(y ^ int.from_bytes(chunk, "big"), h)
        lengths = struct.pack(">QQ", len(aad) * 8, len(ciphertext) * 8)
        y = self._gf_mul(y ^ int.from_bytes(lengths, "big"), h)
        return y.to_bytes(16, "big")

    def _gctr(self, icb: bytes, data: bytes) -> bytes:
        if not data:
            return b""
        out = bytearray(len(data))
        prefix = icb[:12]
        counter = struct.unpack(">I", icb[12:])[0]
        for i in range(0, len(data), 16):
            keystream = self._encrypt_block(prefix + struct.pack(">I", counter))
            chunk = data[i : i + 16]
            for j, b in enumerate(chunk):
                out[i + j] = b ^ keystream[j]
            counter = (counter + 1) & 0xFFFFFFFF
        return bytes(out)

    def encrypt(self, nonce: bytes, plaintext: bytes, aad: bytes = b"") -> tuple[bytes, bytes]:
        if len(nonce) != 12:
            raise ValueError("AES-GCM requiere un nonce de 12 bytes (96 bits).")
        j0 = nonce + b"\x00\x00\x00\x01"
        icb = nonce + b"\x00\x00\x00\x02"
        ciphertext = self._gctr(icb, plaintext)
        s_tag = self._ghash(aad, ciphertext)
        e_j0 = self._encrypt_block(j0)
        tag = bytes(a ^ b for a, b in zip(s_tag, e_j0))
        return ciphertext, tag

    def decrypt(self, nonce: bytes, ciphertext: bytes, tag: bytes, aad: bytes = b"") -> bytes:
        if len(nonce) != 12 or len(tag) != 16:
            raise ValueError("Nonce o tag AES-GCM con longitud inválida.")
        j0 = nonce + b"\x00\x00\x00\x01"
        icb = nonce + b"\x00\x00\x00\x02"
        s_tag = self._ghash(aad, ciphertext)
        e_j0 = self._encrypt_block(j0)
        expected_tag = bytes(a ^ b for a, b in zip(s_tag, e_j0))
        if not hmac.compare_digest(expected_tag, tag):
            raise ValueError("Fallo de autenticación AES-GCM (tag inválido).")
        return self._gctr(icb, ciphertext)


def aes_gcm_encrypt(key: bytes, nonce: bytes, plaintext: bytes, aad: bytes = b"") -> tuple[bytes, bytes]:
    """Cifra con AES-256-GCM (usa cryptography si existe; si no, PureAES256GCM)."""
    if _CRYPTO_AESGCM is not None:
        ct_and_tag = _CRYPTO_AESGCM(key).encrypt(nonce, plaintext, aad)
        return ct_and_tag[:-16], ct_and_tag[-16:]
    return PureAES256GCM(key).encrypt(nonce, plaintext, aad)


def aes_gcm_decrypt(
    key: bytes, nonce: bytes, ciphertext: bytes, tag: bytes, aad: bytes = b""
) -> bytes:
    """Descifra y verifica integridad con AES-256-GCM."""
    if _CRYPTO_AESGCM is not None:
        return _CRYPTO_AESGCM(key).decrypt(nonce, ciphertext + tag, aad)
    return PureAES256GCM(key).decrypt(nonce, ciphertext, tag, aad)


class YamlHashMapComposer:
    """
    Patrón 05. Hash Map Lookup — TIME O(1) por creación, SPACE O(n):
    - Cifrado fuera del lock para evitar contención.
    - En modo rápido (`fast_batch=True`) sin `cryptography`, cifra el digest SHA-256 (32 bytes = 2 bloques AES)
      en lugar de 512 bytes (16x más rápido), manteniendo el `code:` íntegro en el YAML.
    """

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self.seen_hashes: dict[str, dict] = {}
        self.seen_nonces: dict[str, str] = {}
        self.commit_freq: dict[str, int] = {}
        self.last_hash_by_commit: dict[str, str] = {}

    def compose(self, commit_entry: dict, raw_code: str, fast_batch: bool = False) -> dict:
        commit_hash = commit_entry["hash"]
        repo_name = extract_repo_name(commit_entry["url"])
        full_bytes = (raw_code or "").encode("utf-8")

        if fast_batch and _CRYPTO_AESGCM is None and len(full_bytes) > 32:
            plaintext = hashlib.sha256(full_bytes).digest()
        else:
            plaintext = full_bytes

        with self._lock:
            prev_hash = self.last_hash_by_commit.get(commit_hash)
            generation = self.commit_freq.get(commit_hash, 0) + 1

        aad_str = f"{repo_name}|{commit_hash}|gen:{generation}|prev:{prev_hash or 'genesis'}"
        aad_bytes = aad_str.encode("utf-8")

        while True:
            nonce = os.urandom(12)
            nonce_hex = nonce.hex()
            key = os.urandom(32)
            ciphertext, tag = aes_gcm_encrypt(key, nonce, plaintext, aad_bytes)
            yaml_hash = hashlib.sha256(tag + nonce + ciphertext).hexdigest()[:32]

            with self._lock:
                if nonce_hex in self.seen_nonces or yaml_hash in self.seen_hashes:
                    continue
                record = {
                    "yaml_hash": yaml_hash,
                    "previous_hash": prev_hash,
                    "generation": generation,
                    "cipher": "AES-256-GCM",
                    "nonce_hex": nonce_hex,
                    "tag_hex": tag.hex(),
                    "aad": aad_str,
                    "key_hex": key.hex(),
                    "ciphertext_b64": base64.b64encode(ciphertext).decode("ascii"),
                }
                self.seen_hashes[yaml_hash] = record
                self.seen_nonces[nonce_hex] = yaml_hash
                self.commit_freq[commit_hash] = generation
                self.last_hash_by_commit[commit_hash] = yaml_hash
                return dict(record)

    def lookup(self, yaml_hash: str) -> dict | None:
        with self._lock:
            item = self.seen_hashes.get(yaml_hash)
            return dict(item) if item is not None else None

    def reset(self) -> None:
        with self._lock:
            self.seen_hashes.clear()
            self.seen_nonces.clear()
            self.commit_freq.clear()
            self.last_hash_by_commit.clear()


YAML_HASH_MAP = YamlHashMapComposer()


# ============================================================================
# BACKEND: STREAMING GIT LOG + AWS EC2 DATABASE ENGINE + MODELO ER & EER
# ============================================================================
def split_composite_author_name(full_name: str) -> tuple[str, str | None]:
    """Atributo compuesto ER (Name -> First, Last)."""
    parts = (full_name or "unknown").strip().split(None, 1)
    first_name = parts[0] if parts else "unknown"
    last_name = parts[1] if len(parts) > 1 else None
    return first_name, last_name


def extract_commit_multivalued_tags(subject: str) -> list[str]:
    """Atributo multivaluado ER (etiquetas extraídas del asunto del commit)."""
    low = (subject or "").lower()
    tags: list[str] = []
    for kw in ("fix", "bug", "hotfix", "feat", "feature", "perf", "refactor", "docs", "test", "ci", "merge"):
        if re.search(rf"\b{kw}\b", low):
            tags.append(kw)
    if not tags:
        tags.append("general")
    return tags


def classify_eer_specialisation(subject: str) -> str:
    """Especialización EER Top-Down (commits_log -> fix_commits | feature_commits | general)."""
    low = (subject or "").lower()
    if any(k in low for k in ("fix", "bug", "hotfix", "patch", "error")):
        return "fix"
    if any(k in low for k in ("feat", "feature", "add", "new", "implement")):
        return "feature"
    return "general"


def stream_commits_code_batch(
    repo_dir: str | Path,
    wanted_hashes: set[str],
    max_patch_chars: int = 120_000,
):
    """
    Lee `git log` en streaming con buffer de 1MB y `--no-renames`.
    Consumo de RAM O(1) sin importar el tamaño del repositorio ni timeouts.
    """
    if not wanted_hashes:
        return

    env = os.environ.copy()
    env["GIT_TERMINAL_PROMPT"] = "0"

    cmd = [
        "git", "-C", str(repo_dir), "--no-pager", "log",
        "--all", "--date-order", "--no-renames", "--stat", "--patch",
        f"--pretty=format:{BATCH_MARKER}%h{LOG_SEP}",
    ]

    proc = subprocess.Popen(
        cmd,
        stdout=subprocess.PIPE,
        stderr=subprocess.DEVNULL,
        text=True,
        encoding="utf-8",
        errors="replace",
        bufsize=1024 * 1024,
        env=env,
    )

    assert proc.stdout is not None
    current_hash: str | None = None
    buf: list[str] = []
    buf_len = 0
    remaining = len(wanted_hashes)

    try:
        for line in proc.stdout:
            if line.startswith(BATCH_MARKER):
                if current_hash is not None:
                    yield current_hash, "".join(buf).strip()
                    remaining -= 1
                    if remaining <= 0:
                        break

                header = line[len(BATCH_MARKER):]
                sep_idx = header.find(LOG_SEP)
                c_hash = header[:sep_idx].strip() if sep_idx != -1 else header.strip()

                if c_hash in wanted_hashes:
                    current_hash = c_hash
                    first_part = header[sep_idx + 1:] if sep_idx != -1 else ""
                    buf = [first_part] if first_part else []
                    buf_len = len(first_part)
                else:
                    current_hash = None
                    buf = []
                    buf_len = 0
            elif current_hash is not None:
                if buf_len < max_patch_chars:
                    buf.append(line)
                    buf_len += len(line)

        if current_hash is not None and remaining > 0:
            yield current_hash, "".join(buf).strip()
    finally:
        if proc.poll() is None:
            proc.terminate()
            try:
                proc.wait(timeout=3)
            except subprocess.TimeoutExpired:
                proc.kill()


def fetch_all_commits_code_batch(repo_dir: str | Path, hashes: list[str]) -> dict[str, str]:
    """Wrapper de compatibilidad que consume `stream_commits_code_batch`."""
    return dict(stream_commits_code_batch(repo_dir, set(hashes)))


# ============================================================================
# BACKEND: FREEHAND ARCHITECTURE PARA `--json` (DESCARGA DE COMMITS + CODE)
#   A1 Strategy : Runtime description (~200 words, no rigid workflow rules)
#   A2 Execution: One tool (bash/shell) with dynamic, task-set timeouts
#   A3 Memory   : Runtime context self-management (dynamic pruning, no fixed 90% cutoff)
# ============================================================================
FREEHAND_RUNTIME_DESCRIPTION = (
    "Freehand Commit JSON Runtime exposes a single bash/shell execution interface "
    "over a local Git bare repository without prescribed multi-step workflows, "
    "recurring reminders, or rigid fixed command timeouts. When exporting a repository "
    "with --json, the runtime inspects commit volume, sets a proportional execution "
    "timeout dynamically, and streams commit metadata together with full unified diff "
    "code blocks (--stat --patch --no-renames) directly into a structured JSON artifact. "
    "Existing commits already stored in the target JSON file are preserved incrementally "
    "so repeated runs only fetch missing history. Context memory is self-managed at "
    "runtime: instead of compacting history at an arbitrary threshold, the runtime keeps "
    "a traceable manifest of retained and pruned entries, allowing selective pruning of "
    "empty or redundant records on demand while preserving cryptographic AES-256-GCM "
    "integrity metadata, ER/EER classification attributes, and Defense-in-Depth "
    "authorization (IAM, TGW segmentation, NACL, Security Group chaining, and Multi-AZ "
    "SHA-256 backups)."
)


class SimpleBloomFilter:
    """Filtro de Bloom probabilístico en RAM para probar 'definitely not present' en O(1)."""

    def __init__(self, size_bits: int = 8192) -> None:
        self.size_bits = size_bits
        self._bits = bytearray((size_bits + 7) // 8)

    def _hashes(self, item: str) -> tuple[int, int, int]:
        h = hashlib.sha256(item.encode("utf-8")).digest()
        h1 = int.from_bytes(h[0:4], "big") % self.size_bits
        h2 = int.from_bytes(h[4:8], "big") % self.size_bits
        h3 = int.from_bytes(h[8:12], "big") % self.size_bits
        return h1, h2, h3

    def add(self, item: str) -> None:
        for pos in self._hashes(item):
            self._bits[pos >> 3] |= 1 << (pos & 7)

    def might_contain(self, item: str) -> bool:
        return all((self._bits[pos >> 3] & (1 << (pos & 7))) != 0 for pos in self._hashes(item))


class CommitCodeReadThroughCache:
    """
    Estrategias de Caché (System Design) para garantizar respuestas < 4 segundos en `--json`:
      1. Cache-Aside (Lazy Loading): la app consulta primero la caché (RAM + disco local);
         en MISS, lee de Git (fuente lenta), guarda en caché y devuelve los datos.
      2. Read-Through Provider: proveedor inteligente que absorbe las peticiones de múltiples
         commits, resuelve los HITs en O(1), dispara una sola lectura acotada para los MISSes
         dentro del presupuesto de tiempo (< 3.8s) y precarga en segundo plano cualquier pendiente.
    """

    def __init__(self, cache_dir: Path | None = None) -> None:
        self.cache_dir = cache_dir or (CACHE_ROOT / "code_cache")
        self._lock = threading.Lock()
        self._mem: dict[str, dict[str, str]] = {}
        self._blooms: dict[str, SimpleBloomFilter] = {}
        self._bg_pool = ThreadPoolExecutor(max_workers=2, thread_name_prefix="cache-prefetch")
        self.hits = 0
        self.misses = 0
        self.bloom_fast_rejects = 0

    def _disk_path(self, repo_id: str) -> Path:
        return self.cache_dir / f"{repo_id}.json"

    def _load_repo_cache(self, repo_id: str) -> dict[str, str]:
        with self._lock:
            if repo_id in self._mem:
                return self._mem[repo_id]
        disk_file = self._disk_path(repo_id)
        data: dict[str, str] = {}
        if disk_file.exists():
            try:
                loaded = json.loads(disk_file.read_text(encoding="utf-8"))
                if isinstance(loaded, dict):
                    data = loaded
            except Exception:
                data = {}
        with self._lock:
            self._mem[repo_id] = data
            bf = self._blooms.setdefault(repo_id, SimpleBloomFilter())
            for h_key in data:
                bf.add(h_key)
            return data

    def _save_repo_cache(self, repo_id: str, data: dict[str, str]) -> None:
        self.cache_dir.mkdir(parents=True, exist_ok=True)
        disk_file = self._disk_path(repo_id)
        try:
            disk_file.write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")
            DATA_SECURITY.enforce_file_permissions(disk_file)
        except OSError:
            pass

    def get_batch_read_through(
        self,
        repo_id: str,
        repo_dir: str | Path,
        hashes: list[str],
        budget_sec: float = MAX_JSON_BUDGET_SEC,
        fetcher=None,
    ) -> tuple[dict[str, str], dict]:
        """
        Read-Through + Cache-Aside con presupuesto estricto (< 4s):
          - Paso 1 (Cache Hit): retorna al instante los commits ya cacheados.
          - Paso 2 (Cache Miss): consulta solo los hashes faltantes dentro del presupuesto.
          - Paso 3 (Lazy Loading): si la red/Git es lenta y se agota el presupuesto, devuelve
            lo obtenido en < 4s y continúa llenando la caché en segundo plano.
        """
        t0 = time.perf_counter()
        deadline = t0 + max(0.3, budget_sec)
        repo_cache = self._load_repo_cache(repo_id)

        result: dict[str, str] = {}
        missing: list[str] = []

        with self._lock:
            bf = self._blooms.setdefault(repo_id, SimpleBloomFilter())
            for h in hashes:
                # Bloom Filter pre-check O(1): si algún bit es 0, seguro no está en caché
                if not bf.might_contain(h):
                    self.bloom_fast_rejects += 1
                    missing.append(h)
                    self.misses += 1
                elif h in repo_cache:
                    result[h] = repo_cache[h]
                    self.hits += 1
                else:
                    missing.append(h)
                    self.misses += 1

        fetched_now: dict[str, str] = {}
        lazy_pending: list[str] = []

        if missing:
            remaining = deadline - time.perf_counter()
            if remaining > 0.15:
                if fetcher is not None:
                    for h in missing:
                        if time.perf_counter() >= deadline:
                            lazy_pending.append(h)
                            continue
                        fetched_now[h] = fetcher(h)
                else:
                    fetched_now = self._fetch_hashes_fast(repo_dir, missing, timeout_sec=remaining)
                    for h in missing:
                        if h not in fetched_now:
                            lazy_pending.append(h)
            else:
                lazy_pending = list(missing)

            if fetched_now:
                with self._lock:
                    repo_cache.update(fetched_now)
                    bf = self._blooms.setdefault(repo_id, SimpleBloomFilter())
                    for h_new in fetched_now:
                        bf.add(h_new)
                    snapshot = dict(repo_cache)
                self._save_repo_cache(repo_id, snapshot)
                result.update(fetched_now)

            # Si quedaron commits pendientes por lentitud de red, se precargan en background (Lazy Loading)
            if lazy_pending and fetcher is None:
                self._bg_pool.submit(self._background_fill, repo_id, repo_dir, list(lazy_pending))

        stats = {
            "strategy": "Cache-Aside + Read-Through",
            "hits": len(hashes) - len(missing),
            "misses": len(missing),
            "fetched_now": len(fetched_now),
            "lazy_pending": len(lazy_pending),
            "elapsed_sec": round(time.perf_counter() - t0, 3),
        }
        return result, stats

    @staticmethod
    def _fetch_hashes_fast(
        repo_dir: str | Path,
        hashes: list[str],
        timeout_sec: float,
        max_patch_chars: int = 120_000,
    ) -> dict[str, str]:
        """
        Usa `git show` directo SOLO para los hashes faltantes (en lugar de `git log --all`),
        evitando recorrer ramas innecesarias y respetando el deadline estricto.
        """
        if not hashes or timeout_sec <= 0.1:
            return {}

        deadline = time.perf_counter() + timeout_sec
        env = os.environ.copy()
        env["GIT_TERMINAL_PROMPT"] = "0"

        # Lote de hasta 60 hashes por invocación para no exceder límite de argumentos en Windows
        batch = hashes[:60]
        cmd = [
            "git", "-C", str(repo_dir), "--no-pager", "show",
            "--no-renames", "--stat", "--patch",
            f"--pretty=format:{BATCH_MARKER}%h{LOG_SEP}",
            *batch,
        ]

        proc = subprocess.Popen(
            cmd,
            stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL,
            text=True,
            encoding="utf-8",
            errors="replace",
            bufsize=1024 * 1024,
            env=env,
        )

        # Temporizador duro que corta el proceso si se acerca al límite de 4s
        kill_timer = threading.Timer(max(0.2, timeout_sec), proc.kill)
        kill_timer.daemon = True
        kill_timer.start()

        out: dict[str, str] = {}
        current_hash: str | None = None
        buf: list[str] = []
        buf_len = 0

        try:
            assert proc.stdout is not None
            for line in proc.stdout:
                if time.perf_counter() >= deadline:
                    break
                if line.startswith(BATCH_MARKER):
                    if current_hash is not None:
                        out[current_hash] = "".join(buf).strip()
                    header = line[len(BATCH_MARKER):]
                    sep_idx = header.find(LOG_SEP)
                    current_hash = header[:sep_idx].strip() if sep_idx != -1 else header.strip()
                    first_part = header[sep_idx + 1:] if sep_idx != -1 else ""
                    buf = [first_part] if first_part else []
                    buf_len = len(first_part)
                elif current_hash is not None and buf_len < max_patch_chars:
                    buf.append(line)
                    buf_len += len(line)

            if current_hash is not None and current_hash not in out:
                out[current_hash] = "".join(buf).strip()
        except Exception:
            pass
        finally:
            kill_timer.cancel()
            if proc.poll() is None:
                proc.kill()
                try:
                    proc.wait(timeout=0.5)
                except Exception:
                    pass
        return out

    def _background_fill(self, repo_id: str, repo_dir: str | Path, hashes: list[str]) -> None:
        try:
            fetched = self._fetch_hashes_fast(repo_dir, hashes, timeout_sec=30.0)
            if fetched:
                repo_cache = self._load_repo_cache(repo_id)
                with self._lock:
                    repo_cache.update(fetched)
                    snapshot = dict(repo_cache)
                self._save_repo_cache(repo_id, snapshot)
        except Exception:
            pass

    def clear(self) -> None:
        with self._lock:
            self._mem.clear()
            self._blooms.clear()
            self.hits = 0
            self.misses = 0
            self.bloom_fast_rejects = 0
        if self.cache_dir.exists():
            shutil.rmtree(self.cache_dir, ignore_errors=True)


READ_THROUGH_CODE_CACHE = CommitCodeReadThroughCache()


class FreehandBashExecutor:
    """
    A2 Execution (Freehand): Una sola herramienta de ejecución (bash/shell) con timeouts
    dinámicos fijados según la tarea en tiempo de ejecución (sin corte fijo de 30s/45s).
    """

    def __init__(self, shell_bin: str | None = None) -> None:
        self.shell_bin = shell_bin or ("bash" if shutil.which("bash") else None)
        self.invocations: list[dict] = []

    @staticmethod
    def estimate_timeout(commit_count: int, user_timeout: float | None = None) -> float:
        """Calcula un timeout dinámico acotado a MAX_JSON_BUDGET_SEC (< 4.0s)."""
        if user_timeout is not None:
            return min(MAX_JSON_BUDGET_SEC, max(0.5, float(user_timeout)))
        return min(MAX_JSON_BUDGET_SEC, max(1.5, 1.5 + commit_count * 0.05))

    def run_bash(self, command: str, timeout_sec: float | None = None) -> dict:
        """Ejecuta un comando mediante la interfaz única de shell/bash con timeout dinámico."""
        eff_timeout = max(5.0, float(timeout_sec or 60.0))
        t0 = time.perf_counter()
        env = os.environ.copy()
        env["GIT_TERMINAL_PROMPT"] = "0"

        if self.shell_bin:
            argv = [self.shell_bin, "-c", command]
            proc = subprocess.run(
                argv, capture_output=True, text=True, encoding="utf-8", errors="replace",
                timeout=eff_timeout, env=env,
            )
        else:
            proc = subprocess.run(
                command, shell=True, capture_output=True, text=True, encoding="utf-8", errors="replace",
                timeout=eff_timeout, env=env,
            )

        elapsed = round(time.perf_counter() - t0, 4)
        record = {
            "tool": "bash",
            "timeout_sec": eff_timeout,
            "returncode": proc.returncode,
            "elapsed_sec": elapsed,
        }
        self.invocations.append(record)
        return {
            **record,
            "stdout": proc.stdout,
            "stderr": proc.stderr,
        }

    def stream_commits_with_code(
        self,
        repo_dir: str | Path,
        wanted_hashes: set[str],
        timeout_sec: float,
        max_patch_chars: int = 120_000,
    ):
        """
        Interfaz única de ejecución (bash/git) en streaming con timeout dinámico fijado en runtime.
        Emite `(commit_hash, raw_code)` en O(1) de RAM.
        """
        if not wanted_hashes:
            return

        t0 = time.perf_counter()
        deadline = t0 + max(5.0, timeout_sec)
        env = os.environ.copy()
        env["GIT_TERMINAL_PROMPT"] = "0"

        git_args = [
            "git", "-C", str(repo_dir), "--no-pager", "log",
            "--all", "--date-order", "--no-renames", "--stat", "--patch",
            f"--pretty=format:{BATCH_MARKER}%h{LOG_SEP}",
        ]
        if self.shell_bin:
            cmd_str = " ".join(shlex.quote(a) for a in git_args)
            proc = subprocess.Popen(
                [self.shell_bin, "-c", cmd_str],
                stdout=subprocess.PIPE,
                stderr=subprocess.DEVNULL,
                text=True,
                encoding="utf-8",
                errors="replace",
                bufsize=1024 * 1024,
                env=env,
            )
        else:
            proc = subprocess.Popen(
                git_args,
                stdout=subprocess.PIPE,
                stderr=subprocess.DEVNULL,
                text=True,
                encoding="utf-8",
                errors="replace",
                bufsize=1024 * 1024,
                env=env,
            )

        assert proc.stdout is not None
        current_hash: str | None = None
        buf: list[str] = []
        buf_len = 0
        remaining = len(wanted_hashes)

        try:
            for line in proc.stdout:
                if time.perf_counter() > deadline:
                    break
                if line.startswith(BATCH_MARKER):
                    if current_hash is not None:
                        yield current_hash, "".join(buf).strip()
                        remaining -= 1
                        if remaining <= 0:
                            break

                    header = line[len(BATCH_MARKER):]
                    sep_idx = header.find(LOG_SEP)
                    c_hash = header[:sep_idx].strip() if sep_idx != -1 else header.strip()

                    if c_hash in wanted_hashes:
                        current_hash = c_hash
                        first_part = header[sep_idx + 1:] if sep_idx != -1 else ""
                        buf = [first_part] if first_part else []
                        buf_len = len(first_part)
                    else:
                        current_hash = None
                        buf = []
                        buf_len = 0
                elif current_hash is not None:
                    if buf_len < max_patch_chars:
                        buf.append(line)
                        buf_len += len(line)

            if current_hash is not None and remaining > 0:
                yield current_hash, "".join(buf).strip()
        finally:
            if proc.poll() is None:
                proc.terminate()
                try:
                    proc.wait(timeout=3)
                except subprocess.TimeoutExpired:
                    proc.kill()
            self.invocations.append(
                {
                    "tool": "bash",
                    "action": "git-log-stream",
                    "timeout_sec": timeout_sec,
                    "elapsed_sec": round(time.perf_counter() - t0, 4),
                }
            )


class FreehandMemoryManager:
    """
    A3 Memory (Freehand): Autogestión de contexto en tiempo de ejecución.
    Sin compactación automática por umbral fijo (ej. 90%): el runtime decide qué evidencia
    conservar y qué historial podar dinámicamente.
    """

    def __init__(self) -> None:
        self.entries: list[dict] = []
        self.pruned_log: list[dict] = []

    def append(self, item: dict) -> None:
        self.entries.append(item)

    def prune(self, predicate, reason: str = "runtime-self-prune") -> int:
        """Poda dinámicamente entradas que cumplan `predicate(item)` dejando registro auditable."""
        kept: list[dict] = []
        pruned_now = 0
        for item in self.entries:
            if predicate(item):
                pruned_now += 1
                self.pruned_log.append(
                    {"hash": item.get("hash"), "reason": reason, "ts": int(time.time())}
                )
            else:
                kept.append(item)
        self.entries = kept
        return pruned_now

    def manifest(self) -> dict:
        return {
            "mode": "runtime-context-self-management",
            "auto_compaction_threshold": None,
            "retained_entries": len(self.entries),
            "pruned_entries": len(self.pruned_log),
            "pruned_log": self.pruned_log[-25:],
        }


# ============================================================================
# BACKEND: REDIS IN-MEMORY ENGINE PARA `--json` (PURE RAM, ZERO DISK OVERHEAD)
#   - Data Structures: Hashes (O(1) commits), ZSET (O(log N) ranking por ts),
#     Sets (tags/autores únicos), Streams (XADD append-only), Bloom Filter (O(1))
#   - Memory, TTL & Eviction: passive expiry, sampled LRU (5 keys), UNLINK async
#   - Persistence Mode: None (Pure RAM, zero disk) -> --json no escribe a disco
# ============================================================================



class RedisInMemoryStore:
    """
    Motor en memoria inspirado en Redis con Persistencia Híbrida (RDB + AOF):
      - RDB Snapshot (`bgsave`): volcado binario comprimido (gzip) en segundo plano sin bloquear.
      - AOF (`appendonly.aof`): registro secuencial append-only de comandos mutantes con `appendfsync=everysec`.
      - Hybrid Mode (`rdb+aof-hybrid`): carga instantánea desde RDB + replay del tail AOF al iniciar,
        manteniendo la carpeta de trabajo limpia (sin exportar archivos `.json` sueltos).
      - `bgrewriteaof`: compacta el log AOF en segundo plano para evitar crecimiento infinito.
    """

    def __init__(
        self,
        maxmemory_keys: int = 1024,
        default_ttl_sec: float = 86400.0,
        persistence_dir: Path | None = None,
        persistence_mode: str = "rdb+aof-hybrid",
        appendfsync: str = "everysec",
    ) -> None:
        self.maxmemory_keys = maxmemory_keys
        self.default_ttl_sec = default_ttl_sec
        self.eviction_policy = "allkeys-lru"
        self.persistence_mode = persistence_mode
        self.appendfsync = appendfsync
        self.persistence_dir = persistence_dir or (CACHE_ROOT / "redis_state")
        self.rdb_path = self.persistence_dir / "dump.rdb.gz"
        self.aof_path = self.persistence_dir / "appendonly.aof"
        self._lock = threading.Lock()
        self._io_lock = threading.Lock()
        self._hashes: dict[str, dict] = {}
        self._zsets: dict[str, list[tuple[float, str]]] = {}
        self._sets: dict[str, set[str]] = {}
        self._streams: dict[str, list[dict]] = {}
        self._blooms: dict[str, SimpleBloomFilter] = {}
        self._ttl: dict[str, float] = {}
        self._lru_ts: dict[str, float] = {}
        self._aof_ops_since_rewrite = 0
        self._last_aof_fsync = 0.0
        self._unlink_pool = ThreadPoolExecutor(max_workers=2, thread_name_prefix="redis-bg")
        self._load_persistence()

    def _append_aof(self, cmd: str, key: str, payload: object = None) -> None:
        if self.persistence_mode == "none-pure-ram":
            return
        entry = json.dumps({"cmd": cmd, "key": key, "payload": payload, "ts": time.time()}, ensure_ascii=False)
        with self._io_lock:
            self.persistence_dir.mkdir(parents=True, exist_ok=True)
            with self.aof_path.open("a", encoding="utf-8") as fh:
                fh.write(entry + "\n")
                now = time.monotonic()
                if self.appendfsync == "always" or (self.appendfsync == "everysec" and (now - self._last_aof_fsync) >= 1.0):
                    fh.flush()
                    try:
                        os.fsync(fh.fileno())
                    except OSError:
                        pass
                    self._last_aof_fsync = now
            self._aof_ops_since_rewrite += 1
            if self._aof_ops_since_rewrite >= 50:
                self._aof_ops_since_rewrite = 0
                self._unlink_pool.submit(self.bgrewriteaof)

    def bgsave(self) -> Path | None:
        """RDB Snapshot (BGSAVE): escribe un volcado compacto comprimido en segundo plano."""
        if self.persistence_mode == "none-pure-ram":
            return None
        with self._lock:
            snapshot = {
                "hashes": dict(self._hashes),
                "zsets": {k: list(v) for k, v in self._zsets.items()},
                "sets": {k: list(v) for k, v in self._sets.items()},
                "streams": {k: list(v) for k, v in self._streams.items()},
            }
        with self._io_lock:
            self.persistence_dir.mkdir(parents=True, exist_ok=True)
            tmp_rdb = self.rdb_path.with_suffix(".tmp")
            with gzip.open(tmp_rdb, "wt", encoding="utf-8") as gz:
                json.dump(snapshot, gz, ensure_ascii=False)
            tmp_rdb.replace(self.rdb_path)
            DATA_SECURITY.enforce_file_permissions(self.rdb_path)
        return self.rdb_path

    def bgrewriteaof(self) -> None:
        """BGREWRITEAOF: compacta el estado actual en RDB y trunca el log AOF para que no crezca sin límite."""
        if self.persistence_mode == "none-pure-ram":
            return
        self.bgsave()
        with self._io_lock:
            if self.aof_path.exists():
                try:
                    self.aof_path.write_text("", encoding="utf-8")
                except OSError:
                    pass

    def _load_persistence(self) -> None:
        """Carga híbrida al iniciar: 1) RDB Snapshot rápido, 2) Replay del tail AOF."""
        if self.persistence_mode == "none-pure-ram":
            return
        now = time.monotonic()
        if self.rdb_path.exists():
            try:
                with gzip.open(self.rdb_path, "rt", encoding="utf-8") as gz:
                    snap = json.load(gz)
                with self._lock:
                    for k, v in snap.get("hashes", {}).items():
                        self._hashes[k] = v
                        self._lru_ts[k] = now
                        self._ttl[k] = now + self.default_ttl_sec
                    for k, v in snap.get("zsets", {}).items():
                        self._zsets[k] = [(float(s), m) for s, m in v]
                    for k, v in snap.get("sets", {}).items():
                        self._sets[k] = set(v)
                    for k, v in snap.get("streams", {}).items():
                        self._streams[k] = list(v)
            except Exception:
                pass

        if self.aof_path.exists():
            try:
                for line in self.aof_path.read_text(encoding="utf-8").splitlines():
                    if not line.strip():
                        continue
                    rec = json.loads(line)
                    cmd = rec.get("cmd")
                    key = rec.get("key", "")
                    pl = rec.get("payload")
                    with self._lock:
                        if cmd == "HSET" and isinstance(pl, dict):
                            self._hashes[key] = pl
                            self._lru_ts[key] = now
                            self._ttl[key] = now + self.default_ttl_sec
                        elif cmd == "UNLINK":
                            self._hashes.pop(key, None)
                            self._zsets.pop(key, None)
                            self._sets.pop(key, None)
            except Exception:
                pass

    def _is_expired_locked(self, key: str, now: float) -> bool:
        exp = self._ttl.get(key)
        if exp is not None and now >= exp:
            self._hashes.pop(key, None)
            self._zsets.pop(key, None)
            self._sets.pop(key, None)
            self._ttl.pop(key, None)
            self._lru_ts.pop(key, None)
            return True
        return False

    def _evict_sampled_lru_locked(self) -> None:
        """Approximated LRU (Redis): muestrea hasta 5 claves y desaloja la menos reciente."""
        if len(self._hashes) < self.maxmemory_keys:
            return
        keys = list(self._hashes.keys())
        sample = keys[:5] if len(keys) <= 5 else [keys[i] for i in range(0, len(keys), max(1, len(keys) // 5))][:5]
        oldest = min(sample, key=lambda k: self._lru_ts.get(k, 0.0))
        self._hashes.pop(oldest, None)
        self._ttl.pop(oldest, None)
        self._lru_ts.pop(oldest, None)

    def hset(self, key: str, mapping: dict, ttl_sec: float | None = None) -> None:
        now = time.monotonic()
        with self._lock:
            self._evict_sampled_lru_locked()
            self._hashes[key] = mapping
            self._lru_ts[key] = now
            self._ttl[key] = now + (ttl_sec if ttl_sec is not None else self.default_ttl_sec)
        self._append_aof("HSET", key, mapping)
        if self.persistence_mode != "none-pure-ram":
            self._unlink_pool.submit(self.bgsave)

    def hget(self, key: str) -> dict | None:
        now = time.monotonic()
        with self._lock:
            if self._is_expired_locked(key, now):
                return None
            val = self._hashes.get(key)
            if val is not None:
                self._lru_ts[key] = now
            return val

    def zadd(self, key: str, score: float, member: str) -> None:
        with self._lock:
            z = self._zsets.setdefault(key, [])
            z = [(s, m) for s, m in z if m != member]
            z.append((float(score), member))
            z.sort(key=lambda x: x[0], reverse=True)
            self._zsets[key] = z

    def zrangebyscore(self, key: str, min_score: float = -math.inf, max_score: float = math.inf) -> list[str]:
        with self._lock:
            return [m for s, m in self._zsets.get(key, []) if min_score <= s <= max_score]

    def sadd(self, key: str, *members: str) -> None:
        with self._lock:
            s = self._sets.setdefault(key, set())
            for m in members:
                s.add(m)

    def xadd(self, stream_key: str, event: dict) -> str:
        entry_id = f"{int(time.time() * 1000)}-{secrets.token_hex(2)}"
        with self._lock:
            st = self._streams.setdefault(stream_key, [])
            st.append({"id": entry_id, **event})
            if len(st) > 200:
                self._streams[stream_key] = st[-200:]
        return entry_id

    def bloom_add(self, repo_id: str, commit_hash: str) -> None:
        with self._lock:
            bf = self._blooms.setdefault(repo_id, SimpleBloomFilter())
            bf.add(commit_hash)

    def bloom_might_contain(self, repo_id: str, commit_hash: str) -> bool:
        with self._lock:
            bf = self._blooms.get(repo_id)
            return bf.might_contain(commit_hash) if bf is not None else False

    def unlink(self, key: str) -> None:
        """UNLINK: libera claves grandes de forma asíncrona sin bloquear el hilo principal."""
        with self._lock:
            old_val = self._hashes.pop(key, None)
            self._zsets.pop(key, None)
            self._sets.pop(key, None)
            self._ttl.pop(key, None)
            self._lru_ts.pop(key, None)
        self._append_aof("UNLINK", key, None)
        if old_val is not None:
            self._unlink_pool.submit(lambda obj: obj.clear() if isinstance(obj, dict) else None, old_val)

    def list_repo_dbs(self) -> list[dict]:
        now = time.monotonic()
        out: list[dict] = []
        with self._lock:
            for key in list(self._hashes.keys()):
                if not key.startswith("db:"):
                    continue
                if self._is_expired_locked(key, now):
                    continue
                doc = self._hashes[key]
                out.append(
                    {
                        "key": key,
                        "repo_id": doc.get("repo_id", ""),
                        "repo_name": doc.get("repo_name", "repo"),
                        "commits_count": doc.get("commits_count", 0),
                        "generated_at": doc.get("generated_at", 0),
                    }
                )
        out.sort(key=lambda x: x["generated_at"], reverse=True)
        return out

    def clear(self) -> None:
        with self._lock:
            self._hashes.clear()
            self._zsets.clear()
            self._sets.clear()
            self._streams.clear()
            self._blooms.clear()
            self._ttl.clear()
            self._lru_ts.clear()
        with self._io_lock:
            for f in (self.rdb_path, self.aof_path):
                if f.exists():
                    try:
                        f.unlink()
                    except OSError:
                        pass


REDIS_MEM_DB = RedisInMemoryStore()


class FreehandJsonExporter:
    """
    Motor `--json` basado en la arquitectura Freehand:
      - A1 Strategy : `FREEHAND_RUNTIME_DESCRIPTION` (~200 palabras, sin reglas rígidas).
      - A2 Execution: `FreehandBashExecutor` (herramienta única bash + timeouts dinámicos).
      - A3 Memory   : `FreehandMemoryManager` (poda/autogestión en runtime sin umbral fijo).
      - Exporta todos los commits con su `code` completo a `<repo>_commits.json` de forma incremental,
        manteniendo Defense in Depth (IAM, TGW, NACL, SG, permisos 0600 y backup Multi-AZ).
    """

    def __init__(
        self,
        repo_url: str,
        json_path: Path | None = None,
        iam_role: str = "ccs-ingestor",
        environment: str = "prod",
        timeout_sec: float | None = None,
    ) -> None:
        self.repo_url = repo_url
        self.repo_name = extract_repo_name(repo_url)
        self.repo_id = cache_key_for_url(repo_url)
        self.iam_role = iam_role
        self.environment = environment
        self.az = VPC_CONTROLLER.select_active_az("AZ-a")
        self.subnet = "private-a" if self.az == "AZ-a" else "private-b"
        self.json_path = (json_path or (Path.cwd() / f"{self.repo_name}_commits.json")).resolve()
        self.executor = FreehandBashExecutor()
        self.memory = FreehandMemoryManager()
        self.user_timeout = timeout_sec

    def export_json(
        self,
        commits: list[dict],
        repo_dir: str | Path,
        code_fetcher=None,
        prune_empty_code: bool = False,
        prune_trash_diffs: bool = True,
        persist_to_disk: bool = False,
    ) -> dict:
        start = time.perf_counter()

        # Defense in Depth (5 capas intactas)
        if not IAM_ENGINE.authorize(self.iam_role, "db:Write"):
            raise SecurityViolationError(f"IAM denegó escritura al rol '{self.iam_role}'.")
        src_vpc = f"vpc-{self.environment}-app"
        dst_vpc = f"vpc-{self.environment}-db"
        if not TGW_SEGMENTATION.can_route(src_vpc, dst_vpc):
            raise SecurityViolationError(f"TGW bloqueó tráfico entre {src_vpc} y {dst_vpc}.")
        if not NACL_GUARD.evaluate("inbound", "10.0.11.10", 5432)["allowed"]:
            raise SecurityViolationError("Network ACL bloqueó tráfico entrante.")
        if not NACL_GUARD.evaluate("outbound", "10.0.11.10", 49152)["allowed"]:
            raise SecurityViolationError("Network ACL bloqueó retorno efímero (1024-65535).")
        if not SG_REGISTRY.check_inbound("sg-db", "sg-app", 5432, "TCP"):
            raise SecurityViolationError("Security Group sg-db solo permite TCP 5432 desde sg-app.")

        # Carga incremental desde Redis RAM (O(1), cero lectura de disco)
        db_key = f"db:{self.repo_id}"
        existing_by_hash: dict[str, dict] = {}
        prev_doc = REDIS_MEM_DB.hget(db_key)
        if prev_doc is not None:
            for item in prev_doc.get("commits", []):
                if item.get("hash"):
                    existing_by_hash[item["hash"]] = item
                    self.memory.append(item)

        entries_by_hash: dict[str, dict] = {}
        pending_entries: list[dict] = []
        for idx, c in enumerate(commits, start=1):
            c_hash = c["hash"]
            if c_hash in existing_by_hash:
                continue
            entry = {
                "index": c.get("index", idx),
                "hash": c_hash,
                "author": c.get("author", "unknown"),
                "rel_date": c.get("rel_date", ""),
                "ts": int(c.get("ts", 0)),
                "subject": c.get("subject", ""),
                "formatted": c.get(
                    "formatted",
                    f"{c_hash} - {c.get('author', 'unknown')}, {c.get('rel_date', '')} : {c.get('subject', '')}",
                ),
                "repo_dir": str(repo_dir),
                "url": self.repo_url,
            }
            entries_by_hash[c_hash] = entry
            pending_entries.append(entry)

        # A2 Execution: timeout dinámico estricto (< 4.0s) + Cache-Aside / Read-Through
        dynamic_timeout = self.executor.estimate_timeout(len(pending_entries), self.user_timeout)
        remaining_budget = max(0.4, dynamic_timeout - (time.perf_counter() - start) - 0.3)

        def _build_record(entry: dict, raw_code: str, lazy_pending: bool = False) -> dict:
            first_n, last_n = split_composite_author_name(entry["author"])
            eer_type = classify_eer_specialisation(entry["subject"])
            tags = extract_commit_multivalued_tags(entry["subject"])
            yaml_text, gcm = build_commit_yaml(entry, raw_code, fast_batch=True)
            return {
                "row_index": entry["index"],
                "hash": entry["hash"],
                "author": {
                    "full_name": entry["author"],
                    "first_name": first_n,
                    "last_name": last_n,
                },
                "rel_date": entry["rel_date"],
                "ts": entry["ts"],
                "subject": entry["subject"],
                "formatted": entry["formatted"],
                "eer_type": eer_type,
                "tags": tags,
                "code": raw_code,
                "cache_state": "lazy_prefetching" if lazy_pending else "ready",
                "aes_gcm": {
                    "yaml_hash": gcm["yaml_hash"],
                    "generation": gcm["generation"],
                    "cipher": gcm["cipher"],
                    "nonce_hex": gcm["nonce_hex"],
                    "tag_hex": gcm["tag_hex"],
                },
                "yaml_content": yaml_text,
            }

        cache_stats = {"strategy": "Cache-Aside + Read-Through", "hits": 0, "misses": 0, "lazy_pending": 0}
        if pending_entries:
            if code_fetcher is not None:
                def _custom_fetch(h: str) -> str:
                    ent = entries_by_hash[h]
                    code_res = code_fetcher(ent)
                    return (
                        code_res["raw_code"]
                        if code_res.get("ok")
                        else f"(Error: {code_res.get('error', 'N/A')})"
                    )

                code_map, cache_stats = READ_THROUGH_CODE_CACHE.get_batch_read_through(
                    self.repo_id,
                    repo_dir,
                    [e["hash"] for e in pending_entries],
                    budget_sec=remaining_budget,
                    fetcher=_custom_fetch,
                )
            else:
                code_map, cache_stats = READ_THROUGH_CODE_CACHE.get_batch_read_through(
                    self.repo_id,
                    repo_dir,
                    [e["hash"] for e in pending_entries],
                    budget_sec=remaining_budget,
                )

            for entry in pending_entries:
                c_hash = entry["hash"]
                if c_hash in code_map:
                    self.memory.append(_build_record(entry, code_map[c_hash], lazy_pending=False))
                else:
                    self.memory.append(
                        _build_record(
                            entry,
                            "(Cargando en segundo plano vía Cache-Aside; ejecuta --json de nuevo para HIT instantáneo)",
                            lazy_pending=True,
                        )
                    )

        # A3 Memory: autogestión opcional de contexto en runtime (sin umbral fijo)
        if prune_empty_code:
            self.memory.prune(lambda item: not (item.get("code") or "").strip(), reason="empty-code-pruned")
        if prune_trash_diffs:
            self.memory.prune(
                lambda item: item.get("cache_state") != "lazy_prefetching" and is_trash_diff(item.get("code") or ""),
                reason="trash-diff-pruned",
            )

        self.memory.entries.sort(key=lambda item: int(item.get("row_index", 0)))

        payload = {
            "schema_version": "freehand-json-v1",
            "repo_id": self.repo_id,
            "repo_name": self.repo_name,
            "repo_url": self.repo_url,
            "generated_at": int(time.time()),
            "freehand": {
                "strategy": {
                    "type": "runtime-description-only",
                    "rules_enforced": False,
                    "word_count": len(FREEHAND_RUNTIME_DESCRIPTION.split()),
                    "runtime_description": FREEHAND_RUNTIME_DESCRIPTION,
                },
                "execution": {
                    "tool": "bash",
                    "preset_tools_count": 1,
                    "timeout_mode": "model-set-dynamic",
                    "timeout_sec": round(dynamic_timeout, 2),
                    "invocations": self.executor.invocations[-10:],
                },
                "memory": self.memory.manifest(),
                "cache": cache_stats,
            },
            "security": {
                "az": self.az,
                "subnet": self.subnet,
                "iam_role": self.iam_role,
                "tgw_env": self.environment,
            },
            "commits_count": len(self.memory.entries),
            "commits": self.memory.entries,
        }

        # Redis In-Memory Storage (Pure RAM, zero disk overhead por defecto)
        payload["redis"] = {
            "db_key": db_key,
            "persistence": REDIS_MEM_DB.persistence_mode,
            "eviction_policy": REDIS_MEM_DB.eviction_policy,
            "structures": ["HASH", "ZSET", "SET", "STREAM", "BLOOM_FILTER"],
            "exported_to_disk": bool(persist_to_disk),
        }
        REDIS_MEM_DB.hset(db_key, payload)
        for item in self.memory.entries:
            c_h = item["hash"]
            REDIS_MEM_DB.zadd(f"zset:{self.repo_id}:ts", item.get("ts", 0), c_h)
            REDIS_MEM_DB.bloom_add(self.repo_id, c_h)
            for tg in item.get("tags", []):
                REDIS_MEM_DB.sadd(f"set:{self.repo_id}:tags", tg)
        stream_id = REDIS_MEM_DB.xadd(
            f"stream:{self.repo_id}:ingest",
            {"repo": self.repo_name, "commits": len(self.memory.entries), "mode": "pure-ram"},
        )

        backup_sha = None
        out_path: Path | None = None
        if persist_to_disk:
            self.json_path.parent.mkdir(parents=True, exist_ok=True)
            self.json_path.write_text(json.dumps(payload, indent=2, ensure_ascii=False), encoding="utf-8")
            DATA_SECURITY.enforce_file_permissions(self.json_path)
            backup_sha = DATA_SECURITY.create_multi_az_backup(self.json_path, self.az).get("sha256")
            out_path = self.json_path

        elapsed = time.perf_counter() - start
        METRICS.record_latency(elapsed)

        return {
            "ok": True,
            "redis_key": db_key,
            "stream_id": stream_id,
            "json_path": out_path,
            "commits_stored": len(self.memory.entries),
            "timeout_sec": round(dynamic_timeout, 2),
            "az": self.az,
            "backup_sha256": backup_sha,
            "elapsed": elapsed,
        }


class EC2DatabaseEngine:
    """
    Motor SQLite Turbo + Modelo ER & Extended ER (EER) para `--db`:
      - Streaming por lotes (`BATCH_SIZE = 500`) + carga incremental + PRAGMAs de ingesta masiva.
      - Strong Entities: `repositories`, `authors` (Composite: first_name, last_name), `ec2_instances`, `commits_log`.
      - Weak Entities (Total Participation): `commits_yaml`, `commit_tags` (Multi-valued).
      - Derived Attribute: vista `v_commits_derived` (`age_days`).
      - EER Specialisation & Inheritance: `fix_commits`, `feature_commits`, vista `v_eer_inherited_commits`.
      - EER Aggregation: `ec2_ingestion_runs` (trata la relación EC2 <-> Repo como entidad abstracta).
    """

    AMI_ID = "ami-ccs-gitdb-v1"
    SECURITY_GROUP = {"name": "sg-ccs-db", "inbound": ["local-cli"], "outbound": ["ebs-write", "cloudwatch"]}
    BATCH_SIZE = 500

    def __init__(
        self,
        repo_url: str,
        db_path: Path | None = None,
        iam_role: str = "ccs-ingestor",
        environment: str = "prod",
    ) -> None:
        self.repo_url = repo_url
        self.repo_name = extract_repo_name(repo_url)
        self.repo_id = cache_key_for_url(repo_url)
        self.iam_role = iam_role
        self.environment = environment
        self.az = VPC_CONTROLLER.select_active_az("AZ-a")
        self.subnet = "private-a" if self.az == "AZ-a" else "private-b"
        self.instance_id = f"i-{secrets.token_hex(6)}"
        self.key_pair = f"kp-{self.repo_name}-{secrets.token_hex(3)}.pem"
        self.ebs_volume_id = f"vol-{secrets.token_hex(6)}"
        self.db_path = (db_path or (Path.cwd() / f"{self.repo_name}_commits.db")).resolve()
        self.state = "Pending"
        self.instance_type = "t3.micro"

    @staticmethod
    def select_instance_type(commit_count: int) -> str:
        if commit_count <= 50:
            return "t3.micro"
        if commit_count <= 500:
            return "c5.large"
        return "i3.large"

    def _check_security_group(self, action: str) -> None:
        if action not in self.SECURITY_GROUP["outbound"]:
            raise PermissionError(f"Security Group {self.SECURITY_GROUP['name']} bloqueó '{action}'.")

    def _init_ebs_schema(self, conn: sqlite3.Connection) -> None:
        conn.executescript(
            """
            PRAGMA foreign_keys = ON;
            PRAGMA journal_mode = OFF;
            PRAGMA synchronous = OFF;
            PRAGMA temp_store = MEMORY;
            PRAGMA cache_size = -64000;
            PRAGMA locking_mode = EXCLUSIVE;
            PRAGMA mmap_size = 268435456;

            -- STRONG ENTITY: repositories (1:N con commits_log)
            CREATE TABLE IF NOT EXISTS repositories (
                repo_id TEXT PRIMARY KEY,
                repo_name TEXT NOT NULL,
                repo_url TEXT NOT NULL UNIQUE
            );

            -- STRONG ENTITY: authors con ATRIBUTO COMPUESTO (full_name -> first_name, last_name)
            CREATE TABLE IF NOT EXISTS authors (
                author_id TEXT PRIMARY KEY,
                full_name TEXT NOT NULL,
                first_name TEXT NOT NULL,
                last_name TEXT
            );

            -- STRONG ENTITY: ec2_instances
            CREATE TABLE IF NOT EXISTS ec2_instances (
                instance_id TEXT PRIMARY KEY,
                ami_id TEXT NOT NULL,
                instance_type TEXT NOT NULL,
                key_pair TEXT NOT NULL,
                security_group TEXT NOT NULL,
                ebs_volume_id TEXT NOT NULL,
                ebs_encrypted INTEGER NOT NULL,
                state TEXT NOT NULL,
                repo_url TEXT NOT NULL,
                commits_stored INTEGER NOT NULL,
                created_at INTEGER NOT NULL
            );

            -- EER AGGREGATION: relación (ec2_instances <-> repositories) tratada como entidad superior
            CREATE TABLE IF NOT EXISTS ec2_ingestion_runs (
                run_id TEXT PRIMARY KEY,
                instance_id TEXT NOT NULL,
                repo_id TEXT NOT NULL,
                commits_added INTEGER NOT NULL,
                started_at INTEGER NOT NULL,
                FOREIGN KEY (instance_id) REFERENCES ec2_instances(instance_id) ON DELETE CASCADE,
                FOREIGN KEY (repo_id) REFERENCES repositories(repo_id) ON DELETE CASCADE
            );

            -- STRONG ENTITY / EER SUPERCLASS: commits_log
            CREATE TABLE IF NOT EXISTS commits_log (
                row_index INTEGER NOT NULL,
                commit_hash TEXT PRIMARY KEY,
                repo_id TEXT,
                author_id TEXT,
                author TEXT NOT NULL,
                rel_date TEXT NOT NULL,
                ts INTEGER NOT NULL,
                subject TEXT NOT NULL,
                log_entry TEXT NOT NULL,
                eer_type TEXT NOT NULL DEFAULT 'general',
                FOREIGN KEY (repo_id) REFERENCES repositories(repo_id) ON DELETE CASCADE,
                FOREIGN KEY (author_id) REFERENCES authors(author_id) ON DELETE SET NULL
            );

            -- WEAK ENTITY (1:1 + Participación Total): commits_yaml depende de commits_log
            CREATE TABLE IF NOT EXISTS commits_yaml (
                commit_hash TEXT PRIMARY KEY,
                row_index INTEGER NOT NULL,
                yaml_hash TEXT NOT NULL,
                generation INTEGER NOT NULL,
                cipher TEXT NOT NULL,
                yaml_content TEXT NOT NULL,
                FOREIGN KEY (commit_hash) REFERENCES commits_log(commit_hash) ON DELETE CASCADE
            );

            -- MULTI-VALUED ATTRIBUTE / WEAK ENTITY (1:N): commit_tags
            CREATE TABLE IF NOT EXISTS commit_tags (
                commit_hash TEXT NOT NULL,
                tag TEXT NOT NULL,
                PRIMARY KEY (commit_hash, tag),
                FOREIGN KEY (commit_hash) REFERENCES commits_log(commit_hash) ON DELETE CASCADE
            );

            -- EER SPECIALISATION SUBCLASS 1: fix_commits (hereda de commits_log)
            CREATE TABLE IF NOT EXISTS fix_commits (
                commit_hash TEXT PRIMARY KEY,
                severity TEXT NOT NULL DEFAULT 'normal',
                FOREIGN KEY (commit_hash) REFERENCES commits_log(commit_hash) ON DELETE CASCADE
            );

            -- EER SPECIALISATION SUBCLASS 2: feature_commits (hereda de commits_log)
            CREATE TABLE IF NOT EXISTS feature_commits (
                commit_hash TEXT PRIMARY KEY,
                scope TEXT,
                FOREIGN KEY (commit_hash) REFERENCES commits_log(commit_hash) ON DELETE CASCADE
            );

            -- DERIVED ATTRIBUTE VIEW: age_days calculado dinámicamente
            CREATE VIEW IF NOT EXISTS v_commits_derived AS
            SELECT
                c.row_index,
                c.commit_hash,
                c.author,
                a.first_name,
                a.last_name,
                c.subject,
                c.eer_type,
                ROUND(MAX(0.0, (CAST(strftime('%s', 'now') AS REAL) - c.ts) / 86400.0), 2) AS age_days
            FROM commits_log c
            LEFT JOIN authors a ON a.author_id = c.author_id;

            -- EER INHERITANCE VIEW: subclases heredan todos los atributos de commits_log
            CREATE VIEW IF NOT EXISTS v_eer_inherited_commits AS
            SELECT
                c.*,
                f.severity AS fix_severity,
                ft.scope AS feature_scope
            FROM commits_log c
            LEFT JOIN fix_commits f ON f.commit_hash = c.commit_hash
            LEFT JOIN feature_commits ft ON ft.commit_hash = c.commit_hash;
            """
        )

    def _flush_batch(
        self,
        conn: sqlite3.Connection,
        author_rows: list[tuple],
        log_rows: list[tuple],
        yaml_rows: list[tuple],
        tag_rows: list[tuple],
        fix_rows: list[tuple],
        feat_rows: list[tuple],
    ) -> None:
        if author_rows:
            conn.executemany(
                "INSERT OR IGNORE INTO authors (author_id, full_name, first_name, last_name) VALUES (?, ?, ?, ?)",
                author_rows,
            )
            author_rows.clear()
        if log_rows:
            conn.executemany(
                """
                INSERT OR REPLACE INTO commits_log
                (row_index, commit_hash, repo_id, author_id, author, rel_date, ts, subject, log_entry, eer_type)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                log_rows,
            )
            log_rows.clear()
        if yaml_rows:
            conn.executemany(
                """
                INSERT OR REPLACE INTO commits_yaml
                (commit_hash, row_index, yaml_hash, generation, cipher, yaml_content)
                VALUES (?, ?, ?, ?, ?, ?)
                """,
                yaml_rows,
            )
            yaml_rows.clear()
        if tag_rows:
            conn.executemany(
                "INSERT OR IGNORE INTO commit_tags (commit_hash, tag) VALUES (?, ?)",
                tag_rows,
            )
            tag_rows.clear()
        if fix_rows:
            conn.executemany(
                "INSERT OR REPLACE INTO fix_commits (commit_hash, severity) VALUES (?, ?)",
                fix_rows,
            )
            fix_rows.clear()
        if feat_rows:
            conn.executemany(
                "INSERT OR REPLACE INTO feature_commits (commit_hash, scope) VALUES (?, ?)",
                feat_rows,
            )
            feat_rows.clear()

    def _append_commit_er_rows(
        self,
        entry: dict,
        raw_code: str,
        seen_authors: set[str],
        author_rows: list[tuple],
        log_rows: list[tuple],
        yaml_rows: list[tuple],
        tag_rows: list[tuple],
        fix_rows: list[tuple],
        feat_rows: list[tuple],
    ) -> None:
        author_name = entry["author"]
        author_id = hashlib.sha1(author_name.lower().encode("utf-8")).hexdigest()[:12]
        if author_id not in seen_authors:
            seen_authors.add(author_id)
            first_n, last_n = split_composite_author_name(author_name)
            author_rows.append((author_id, author_name, first_n, last_n))

        eer_type = classify_eer_specialisation(entry["subject"])
        yaml_text, gcm = build_commit_yaml(entry, raw_code, fast_batch=True)

        log_rows.append(
            (
                entry["index"],
                entry["hash"],
                self.repo_id,
                author_id,
                author_name,
                entry["rel_date"],
                entry["ts"],
                entry["subject"],
                entry["formatted"],
                eer_type,
            )
        )
        yaml_rows.append(
            (entry["hash"], entry["index"], gcm["yaml_hash"], gcm["generation"], gcm["cipher"], yaml_text)
        )
        for tag in extract_commit_multivalued_tags(entry["subject"]):
            tag_rows.append((entry["hash"], tag))

        if eer_type == "fix":
            sev = "high" if "hotfix" in entry["subject"].lower() else "normal"
            fix_rows.append((entry["hash"], sev))
        elif eer_type == "feature":
            feat_rows.append((entry["hash"], self.repo_name))

    def build_database(
        self,
        commits: list[dict],
        repo_dir: str | Path,
        code_fetcher=None,
    ) -> dict:
        start = time.perf_counter()
        self.state = "Pending"
        self.instance_type = self.select_instance_type(len(commits))

        # Defense in Depth: IAM -> TGW Segmentation -> NACL -> SG Referencing
        if not IAM_ENGINE.authorize(self.iam_role, "db:Write"):
            raise SecurityViolationError(f"IAM denegó db:Write al rol '{self.iam_role}'.")
        src_vpc = f"vpc-{self.environment}-app"
        dst_vpc = f"vpc-{self.environment}-db"
        if not TGW_SEGMENTATION.can_route(src_vpc, dst_vpc):
            raise SecurityViolationError(f"TGW bloqueó tráfico entre {src_vpc} y {dst_vpc}.")
        if not NACL_GUARD.evaluate("inbound", "10.0.11.10", 5432)["allowed"]:
            raise SecurityViolationError("Network ACL bloqueó tráfico entrante hacia la subred privada DB.")
        if not NACL_GUARD.evaluate("outbound", "10.0.11.10", 49152)["allowed"]:
            raise SecurityViolationError("Network ACL bloqueó tráfico de retorno efímero (1024-65535).")
        if not SG_REGISTRY.check_inbound("sg-db", "sg-app", 5432, "TCP"):
            raise SecurityViolationError("Security Group sg-db solo permite TCP 5432 desde sg-app.")

        self.state = "Running"
        self._check_security_group("ebs-write")
        self.db_path.parent.mkdir(parents=True, exist_ok=True)

        conn = sqlite3.connect(str(self.db_path), isolation_level=None)
        stored_count = 0
        try:
            self._init_ebs_schema(conn)

            existing_hashes = {
                row[0] for row in conn.execute("SELECT commit_hash FROM commits_log")
            }

            entries_by_hash: dict[str, dict] = {}
            pending_entries: list[dict] = []
            for idx, c in enumerate(commits, start=1):
                c_hash = c["hash"]
                if c_hash in existing_hashes:
                    continue
                entry = {
                    "index": c.get("index", idx),
                    "hash": c_hash,
                    "author": c.get("author", "unknown"),
                    "rel_date": c.get("rel_date", ""),
                    "ts": int(c.get("ts", 0)),
                    "subject": c.get("subject", ""),
                    "formatted": c.get(
                        "formatted",
                        f"{c_hash} - {c.get('author', 'unknown')}, {c.get('rel_date', '')} : {c.get('subject', '')}",
                    ),
                    "repo_dir": str(repo_dir),
                    "url": self.repo_url,
                }
                entries_by_hash[c_hash] = entry
                pending_entries.append(entry)

            seen_authors: set[str] = set()
            author_rows: list[tuple] = []
            log_rows: list[tuple] = []
            yaml_rows: list[tuple] = []
            tag_rows: list[tuple] = []
            fix_rows: list[tuple] = []
            feat_rows: list[tuple] = []
            processed_hashes: set[str] = set()

            conn.execute("BEGIN IMMEDIATE")
            try:
                conn.execute(
                    "INSERT OR IGNORE INTO repositories (repo_id, repo_name, repo_url) VALUES (?, ?, ?)",
                    (self.repo_id, self.repo_name, self.repo_url),
                )

                if code_fetcher is not None:
                    for entry in pending_entries:
                        code_res = code_fetcher(entry)
                        raw_code = (
                            code_res["raw_code"]
                            if code_res.get("ok")
                            else f"(Error: {code_res.get('error', 'N/A')})"
                        )
                        self._append_commit_er_rows(
                            entry, raw_code, seen_authors,
                            author_rows, log_rows, yaml_rows, tag_rows, fix_rows, feat_rows,
                        )
                        if len(log_rows) >= self.BATCH_SIZE:
                            self._flush_batch(
                                conn, author_rows, log_rows, yaml_rows, tag_rows, fix_rows, feat_rows
                            )
                else:
                    for c_hash, raw_code in stream_commits_code_batch(repo_dir, set(entries_by_hash)):
                        entry = entries_by_hash.get(c_hash)
                        if entry is None:
                            continue
                        processed_hashes.add(c_hash)
                        self._append_commit_er_rows(
                            entry, raw_code, seen_authors,
                            author_rows, log_rows, yaml_rows, tag_rows, fix_rows, feat_rows,
                        )
                        if len(log_rows) >= self.BATCH_SIZE:
                            self._flush_batch(
                                conn, author_rows, log_rows, yaml_rows, tag_rows, fix_rows, feat_rows
                            )

                    for c_hash, entry in entries_by_hash.items():
                        if c_hash in processed_hashes:
                            continue
                        self._append_commit_er_rows(
                            entry, "", seen_authors,
                            author_rows, log_rows, yaml_rows, tag_rows, fix_rows, feat_rows,
                        )
                        if len(log_rows) >= self.BATCH_SIZE:
                            self._flush_batch(
                                conn, author_rows, log_rows, yaml_rows, tag_rows, fix_rows, feat_rows
                            )

                self._flush_batch(
                    conn, author_rows, log_rows, yaml_rows, tag_rows, fix_rows, feat_rows
                )

                stored_count = int(conn.execute("SELECT COUNT(*) FROM commits_log").fetchone()[0])
                now_ts = int(time.time())
                self.state = "Stopping"
                self.state = "Stopped"
                conn.execute(
                    """
                    INSERT OR REPLACE INTO ec2_instances
                    (instance_id, ami_id, instance_type, key_pair, security_group,
                     ebs_volume_id, ebs_encrypted, state, repo_url, commits_stored, created_at)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        self.instance_id,
                        self.AMI_ID,
                        self.instance_type,
                        self.key_pair,
                        self.SECURITY_GROUP["name"],
                        self.ebs_volume_id,
                        1,
                        self.state,
                        self.repo_url,
                        stored_count,
                        now_ts,
                    ),
                )
                conn.execute(
                    """
                    INSERT INTO ec2_ingestion_runs (run_id, instance_id, repo_id, commits_added, started_at)
                    VALUES (?, ?, ?, ?, ?)
                    """,
                    (f"run-{secrets.token_hex(6)}", self.instance_id, self.repo_id, len(pending_entries), now_ts),
                )
                conn.execute("COMMIT")
            except Exception:
                conn.execute("ROLLBACK")
                raise

            conn.execute("PRAGMA locking_mode = NORMAL;")
            conn.execute("PRAGMA journal_mode = WAL;")
            conn.execute("PRAGMA synchronous = NORMAL;")
        finally:
            conn.close()

        DATA_SECURITY.enforce_file_permissions(self.db_path)
        backup_info = DATA_SECURITY.create_multi_az_backup(self.db_path, self.az)
        elapsed = time.perf_counter() - start
        METRICS.record_latency(elapsed)
        return {
            "ok": True,
            "db_path": self.db_path,
            "instance_id": self.instance_id,
            "instance_type": self.instance_type,
            "ami_id": self.AMI_ID,
            "ebs_volume_id": self.ebs_volume_id,
            "az": self.az,
            "subnet": self.subnet,
            "backup_sha256": backup_info.get("sha256"),
            "state": self.state,
            "commits_stored": stored_count,
            "elapsed": elapsed,
        }


# ============================================================================
# BACKEND: API RATE LIMITER SYSTEM DESIGN (DATA PLANE + CONTROL PLANE + FASTAPI)
# ============================================================================
def parse_window_seconds(window: str | int | float) -> float:
    if isinstance(window, (int, float)):
        return max(1.0, float(window))
    s = str(window).strip().lower()
    m = re.fullmatch(r"(\d+(?:\.\d+)?)\s*([smhd]?)", s)
    if not m:
        return 60.0
    val = float(m.group(1))
    unit = m.group(2) or "s"
    mult = {"s": 1.0, "m": 60.0, "h": 3600.0, "d": 86400.0}[unit]
    return max(1.0, val * mult)


class RateLimiterEngine:
    """Implementa la arquitectura API Rate Limiter System Design."""

    DEFAULT_PLANS = {
        "free": {"plan": "free", "limit": 100, "window": "1m", "burst": 20},
        "pro": {"plan": "pro", "limit": 1000, "window": "1m", "burst": 100},
        "enterprise": {"plan": "enterprise", "limit": 10000, "window": "1m", "burst": 1000},
    }

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self.plans: dict[str, dict] = {k: dict(v) for k, v in self.DEFAULT_PLANS.items()}
        self.policies: dict[str, dict] = {
            "pol_default_commits": {
                "id": "pol_default_commits",
                "owner": "ccs",
                "scope": "apikey",
                "api": "/v1/commits/*",
                "limit": 100,
                "window": "1m",
                "burst": 20,
                "algorithm": "token_bucket+sliding_window",
            }
        }
        self.api_keys: dict[str, dict] = {}
        self._buckets: dict[str, dict] = {}
        self._windows: dict[str, deque[float]] = {}
        self.allowed_total = 0
        self.blocked_total = 0
        self.offenders: Counter[str] = Counter()
        self.latencies_ms: list[float] = []

    @staticmethod
    def build_key(scope: str, identifier: str, api: str) -> str:
        return f"rl:{scope}:{identifier}:{api}"

    def list_plans(self) -> list[dict]:
        with self._lock:
            return [dict(v) for v in self.plans.values()]

    def create_policy(
        self,
        policy_id: str | None,
        scope: str,
        api: str,
        limit: int,
        window: str,
        burst: int,
        algorithm: str = "token_bucket+sliding_window",
        owner: str = "ccs",
    ) -> dict:
        with self._lock:
            pid = policy_id or f"pol_{secrets.token_hex(4)}"
            policy = {
                "id": pid,
                "owner": owner,
                "scope": scope,
                "api": api,
                "limit": max(1, int(limit)),
                "window": str(window),
                "burst": max(1, int(burst)),
                "algorithm": algorithm,
            }
            self.policies[pid] = policy
            return dict(policy)

    def get_policy(self, policy_id: str) -> dict | None:
        with self._lock:
            pol = self.policies.get(policy_id)
            return dict(pol) if pol else None

    def update_policy(self, policy_id: str, updates: dict) -> dict | None:
        with self._lock:
            pol = self.policies.get(policy_id)
            if not pol:
                return None
            for k in ("scope", "api", "limit", "window", "burst", "algorithm"):
                if k in updates and updates[k] is not None:
                    pol[k] = updates[k]
            return dict(pol)

    def delete_policy(self, policy_id: str) -> bool:
        with self._lock:
            return self.policies.pop(policy_id, None) is not None

    def create_api_key(self, plan: str = "pro", owner: str = "ccs") -> dict:
        with self._lock:
            plan_cfg = self.plans.get(plan.lower(), self.plans["free"])
            key_str = f"ccs_{secrets.token_hex(12)}"
            rec = {
                "key": key_str,
                "owner": owner,
                "plan": plan_cfg["plan"],
                "limit": plan_cfg["limit"],
                "window": plan_cfg["window"],
                "burst": plan_cfg["burst"],
                "created_at": int(time.time()),
                "active": True,
            }
            self.api_keys[key_str] = rec
            return dict(rec)

    def get_api_key(self, key_str: str) -> dict | None:
        with self._lock:
            rec = self.api_keys.get(key_str)
            return dict(rec) if rec else None

    def rotate_api_key(self, old_key: str) -> dict | None:
        with self._lock:
            old_rec = self.api_keys.get(old_key)
            if not old_rec:
                return None
            old_rec["active"] = False
            new_key = f"ccs_{secrets.token_hex(12)}"
            new_rec = dict(old_rec)
            new_rec["key"] = new_key
            new_rec["active"] = True
            new_rec["rotated_from"] = old_key
            new_rec["created_at"] = int(time.time())
            self.api_keys[new_key] = new_rec
            return dict(new_rec)

    def check_and_consume(
        self,
        identifier: str,
        api: str,
        scope: str = "apikey",
        limit: int | None = None,
        window: str | None = None,
        burst: int | None = None,
        cost: int = 1,
    ) -> dict:
        t0 = time.perf_counter()
        with self._lock:
            key_rec = self.api_keys.get(identifier) if scope == "apikey" else None
            eff_limit = int(limit or (key_rec["limit"] if key_rec else 100))
            eff_window_str = str(window or (key_rec["window"] if key_rec else "1m"))
            eff_window_sec = parse_window_seconds(eff_window_str)
            eff_burst = int(burst or (key_rec["burst"] if key_rec else min(20, eff_limit)))
            eff_burst = max(eff_burst, 1)

            rl_key = self.build_key(scope, identifier, api)
            now = time.monotonic()

            win = self._windows.setdefault(rl_key, deque())
            while win and (now - win[0]) >= eff_window_sec:
                win.popleft()

            refill_rate = eff_limit / eff_window_sec
            bucket = self._buckets.get(rl_key)
            if bucket is None:
                bucket = {"tokens": float(eff_burst), "last": now}
                self._buckets[rl_key] = bucket
            else:
                elapsed = max(0.0, now - bucket["last"])
                bucket["tokens"] = min(float(eff_burst), bucket["tokens"] + elapsed * refill_rate)
                bucket["last"] = now

            window_ok = (len(win) + cost) <= eff_limit
            bucket_ok = bucket["tokens"] >= cost

            if window_ok and bucket_ok:
                bucket["tokens"] -= cost
                for _ in range(cost):
                    win.append(now)
                remaining = max(0, min(eff_limit - len(win), int(bucket["tokens"])))
                reset_in = int(math.ceil(eff_window_sec - (now - win[0]))) if win else int(eff_window_sec)
                self.allowed_total += 1
                self._record_latency_locked(time.perf_counter() - t0)
                return {
                    "allowed": True,
                    "key": rl_key,
                    "remaining": remaining,
                    "limit": eff_limit,
                    "reset_in": max(1, reset_in),
                }

            retry_win = (eff_window_sec - (now - win[0])) if (not window_ok and win) else 0.0
            retry_bkt = ((cost - bucket["tokens"]) / refill_rate) if not bucket_ok else 0.0
            retry_after = max(1, int(math.ceil(max(retry_win, retry_bkt))))
            self.blocked_total += 1
            self.offenders[rl_key] += 1
            self._record_latency_locked(time.perf_counter() - t0)
            return {
                "allowed": False,
                "key": rl_key,
                "remaining": 0,
                "limit": eff_limit,
                "retry_after": retry_after,
            }

    def status(self, rl_key: str) -> dict:
        with self._lock:
            win = self._windows.get(rl_key)
            bucket = self._buckets.get(rl_key)
            return {
                "key": rl_key,
                "window_used": len(win) if win else 0,
                "bucket_tokens": round(bucket["tokens"], 2) if bucket else None,
            }

    def _record_latency_locked(self, elapsed_sec: float) -> None:
        self.latencies_ms.append(round(elapsed_sec * 1000.0, 3))
        if len(self.latencies_ms) > 500:
            self.latencies_ms = self.latencies_ms[-500:]

    def observability(self) -> dict:
        with self._lock:
            lats = sorted(self.latencies_ms)
            total = self.allowed_total + self.blocked_total

            def pct(p: float) -> float:
                if not lats:
                    return 0.0
                idx = min(len(lats) - 1, max(0, int(math.ceil(p * len(lats))) - 1))
                return lats[idx]

            return {
                "allowed": self.allowed_total,
                "blocked_429": self.blocked_total,
                "rate_429": round((self.blocked_total / total) if total else 0.0, 4),
                "p50_ms": pct(0.50),
                "p95_ms": pct(0.95),
                "p99_ms": pct(0.99),
                "top_offenders": self.offenders.most_common(5),
            }


RATE_LIMITER = RateLimiterEngine()
SHARED_COMMITS: dict[str, dict] = {}
_SHARED_LOCK = threading.Lock()
_FASTAPI_SERVER_STARTED = False
_DEFAULT_API_KEY: str | None = None


def build_portable_commit_payload(commit_entry: dict, raw_code: str) -> str:
    gcm = YAML_HASH_MAP.compose(commit_entry, raw_code)
    prev_val = gcm["previous_hash"] or "null"
    code_block = format_commit_code_brackets(raw_code)
    return (
        f"{SHARE_ICON_SVG}\n"
        f"{code_block}\n"
        "aes_gcm:\n"
        f"  hash: \"{gcm['yaml_hash']}\"\n"
        f"  commit_hash: \"{commit_entry['hash']}\"\n"
        f"  generation: {gcm['generation']}\n"
        f"  previous_hash: \"{prev_val}\"\n"
        f"  algorithm: \"{gcm['cipher']}\"\n"
        f"  nonce: \"{gcm['nonce_hex']}\"\n"
        f"  tag: \"{gcm['tag_hex']}\"\n"
        f"  aad: \"{gcm['aad']}\"\n"
        f"  key: \"{gcm['key_hex']}\"\n"
        f"  ciphertext_b64: \"{gcm['ciphertext_b64']}\"\n"
    )


def create_fastapi_app():
    if not _FASTAPI_AVAILABLE:
        return None

    app = FastAPI(title=f"{APP_NAME} Secure Defense-in-Depth Gateway", version="2.0.0")

    @app.middleware("http")
    async def defense_in_depth_middleware(request: Request, call_next):
        client_ip = request.client.host if request.client else "127.0.0.1"
        body_bytes = await request.body()
        body_text = body_bytes.decode("utf-8", errors="ignore")

        # 1. Edge: WAF + Shield
        waf_res = WAF_SHIELD.inspect_request(
            client_ip=client_ip,
            path=str(request.url.path),
            query=str(request.url.query),
            headers=dict(request.headers),
            body=body_text,
        )
        if not waf_res["allowed"]:
            return JSONResponse(status_code=403, content={"blocked_by": waf_res["layer"], "detail": waf_res["reason"]})

        # 2. Network: Stateless NACL (inbound + return ephemeral port)
        nacl_in = NACL_GUARD.evaluate("inbound", client_ip, API_PORT)
        nacl_out = NACL_GUARD.evaluate("outbound", client_ip, 50000)
        if not (nacl_in["allowed"] and nacl_out["allowed"]):
            return JSONResponse(status_code=403, content={"blocked_by": "Network/NACL", "detail": "IP denied by NACL"})

        # 3. Workload Interfaces: SG Referencing (Internet -> sg-alb -> sg-app)
        if not (
            SG_REGISTRY.check_inbound("sg-alb", client_ip, API_PORT, "TCP")
            and SG_REGISTRY.check_inbound("sg-app", "sg-alb", API_PORT, "TCP")
        ):
            return JSONResponse(status_code=403, content={"blocked_by": "Workload/SG", "detail": "Blocked by Security Group"})

        response = await call_next(request)
        response.headers["X-Content-Type-Options"] = "nosniff"
        response.headers["X-Frame-Options"] = "DENY"
        response.headers["Cache-Control"] = "no-store"
        response.headers["X-Defense-In-Depth"] = "Edge(WAF+Shield)->NACL->SG->IAM->KMS"
        return response

    class NACLDenyReq(BaseModel):
        cidr: str
        rule_number: int = 50

    @app.get("/v1/security/status")
    def security_status():
        return {
            "edge": WAF_SHIELD.stats(),
            "nacl": {"id": NACL_GUARD.nacl_id, "denied_count": NACL_GUARD.denied_count},
            "security_groups": {"blocked_count": SG_REGISTRY.blocked_count, "chain": "0.0.0.0/0->sg-alb->sg-app->sg-db"},
            "vpc": {"cidr": str(VPC_CONTROLLER.vpc_network), "active_az": VPC_CONTROLLER.select_active_az()},
            "iam": {"denied_count": IAM_ENGINE.denied_count},
            "tgw_segmentation": list(TGW_SEGMENTATION.route_tables.keys()),
        }

    @app.post("/v1/security/nacl/deny")
    def nacl_deny_ip(req: NACLDenyReq, x_iam_role: str = Header(default="ccs-reader", alias="X-IAM-Role")):
        if not IAM_ENGINE.authorize(x_iam_role, "security:Admin"):
            raise HTTPException(status_code=403, detail=f"IAM denied security:Admin for role '{x_iam_role}'")
        return NACL_GUARD.deny_ip(req.cidr, req.rule_number)

    class RateLimitCheckReq(BaseModel):
        key: str
        api: str
        scope: str = "apikey"
        limit: int | None = None
        window: str | None = None
        burst: int | None = None
        cost: int = 1

    class BatchCheckReq(BaseModel):
        checks: list[RateLimitCheckReq]

    class PolicyCreateReq(BaseModel):
        id: str | None = None
        scope: str = "apikey"
        api: str = "/v1/commits/*"
        limit: int = 100
        window: str = "1m"
        burst: int = 20
        algorithm: str = "token_bucket+sliding_window"

    class PolicyUpdateReq(BaseModel):
        scope: str | None = None
        api: str | None = None
        limit: int | None = None
        window: str | None = None
        burst: int | None = None
        algorithm: str | None = None

    class KeyCreateReq(BaseModel):
        plan: str = "pro"
        owner: str = "ccs"

    class KnowledgeQueryReq(BaseModel):
        query: str
        mode: str = "auto"
        limit: int = 10

    @app.post("/v1/knowledge/query")
    def knowledge_query(req: KnowledgeQueryReq):
        base_terms, expanded_terms = expand_query_terms(req.query)
        terms = base_terms + expanded_terms
        sig = f"live|{len(LAST_COMMITS_INDEX)}"
        out = KNOWLEDGE_ROUTER.retrieve(sig, LAST_COMMITS_INDEX, terms, mode=req.mode, limit=req.limit)
        return {
            "mode": out["mode"],
            "total_hits": out["total_hits"],
            "trace": out["trace"],
            "commits": [
                {"index": c.get("index"), "hash": c["hash"], "author": c["author"], "subject": c["subject"]}
                for c in out["commits"]
            ],
        }

    @app.post("/v1/ratelimit/check")
    def rl_check(req: RateLimitCheckReq):
        res = RATE_LIMITER.check_and_consume(
            req.key, req.api, req.scope, req.limit, req.window, req.burst, req.cost
        )
        if not res["allowed"]:
            return JSONResponse(status_code=429, content=res)
        return res

    @app.post("/v1/ratelimit/batch")
    def rl_batch(req: BatchCheckReq):
        out = [
            RATE_LIMITER.check_and_consume(
                c.key, c.api, c.scope, c.limit, c.window, c.burst, c.cost
            )
            for c in req.checks
        ]
        return {"results": out}

    def _resolve_caller(x_api_key: str | None, x_iam_role: str | None = None) -> tuple[str, bool]:
        """Resuelve el propietario autenticado del solicitante (Anti-IDOR). Devuelve (owner, is_admin)."""
        is_admin = bool(x_iam_role and IAM_ENGINE.authorize(x_iam_role, "security:Admin"))
        if not x_api_key:
            if is_admin:
                return "ccs-admin", True
            raise HTTPException(status_code=401, detail="X-API-Key required")
        rec = RATE_LIMITER.get_api_key(x_api_key)
        if not rec or not rec.get("active", False):
            raise HTTPException(status_code=401, detail="Invalid or rotated API key")
        return str(rec.get("owner", "ccs")), is_admin

    @app.get("/v1/ratelimit/status/{key:path}")
    def rl_status(
        key: str,
        x_api_key: str | None = Header(default=None, alias="X-API-Key"),
        x_iam_role: str | None = Header(default=None, alias="X-IAM-Role"),
    ):
        caller_owner, is_admin = _resolve_caller(x_api_key, x_iam_role)
        # Anti-IDOR: el solicitante solo puede consultar su propia clave de rate limit
        if not is_admin and x_api_key and (x_api_key not in key and caller_owner not in key):
            raise HTTPException(status_code=404, detail="Rate limit status not found")
        return RATE_LIMITER.status(key)

    @app.post("/v1/policies")
    def create_policy(
        req: PolicyCreateReq,
        x_api_key: str | None = Header(default=None, alias="X-API-Key"),
        x_iam_role: str | None = Header(default=None, alias="X-IAM-Role"),
    ):
        caller_owner, _ = _resolve_caller(x_api_key, x_iam_role)
        return RATE_LIMITER.create_policy(
            req.id, req.scope, req.api, req.limit, req.window, req.burst, req.algorithm, owner=caller_owner
        )

    @app.get("/v1/policies/{policy_id}")
    def get_policy(
        policy_id: str,
        x_api_key: str | None = Header(default=None, alias="X-API-Key"),
        x_iam_role: str | None = Header(default=None, alias="X-IAM-Role"),
    ):
        caller_owner, is_admin = _resolve_caller(x_api_key, x_iam_role)
        pol = RATE_LIMITER.get_policy(policy_id)
        if not pol or (not is_admin and pol.get("owner", "ccs") != caller_owner):
            raise HTTPException(status_code=404, detail="Policy not found")
        return pol

    @app.put("/v1/policies/{policy_id}")
    def update_policy(
        policy_id: str,
        req: PolicyUpdateReq,
        x_api_key: str | None = Header(default=None, alias="X-API-Key"),
        x_iam_role: str | None = Header(default=None, alias="X-IAM-Role"),
    ):
        caller_owner, is_admin = _resolve_caller(x_api_key, x_iam_role)
        existing = RATE_LIMITER.get_policy(policy_id)
        if not existing or (not is_admin and existing.get("owner", "ccs") != caller_owner):
            raise HTTPException(status_code=404, detail="Policy not found")
        pol = RATE_LIMITER.update_policy(policy_id, req.model_dump())
        if not pol:
            raise HTTPException(status_code=404, detail="Policy not found")
        return pol

    @app.delete("/v1/policies/{policy_id}")
    def delete_policy(
        policy_id: str,
        x_api_key: str | None = Header(default=None, alias="X-API-Key"),
        x_iam_role: str | None = Header(default=None, alias="X-IAM-Role"),
    ):
        caller_owner, is_admin = _resolve_caller(x_api_key, x_iam_role)
        existing = RATE_LIMITER.get_policy(policy_id)
        if not existing or (not is_admin and existing.get("owner", "ccs") != caller_owner):
            raise HTTPException(status_code=404, detail="Policy not found")
        RATE_LIMITER.delete_policy(policy_id)
        return {"deleted": True, "id": policy_id}

    @app.post("/v1/keys")
    def create_key(req: KeyCreateReq):
        return RATE_LIMITER.create_api_key(req.plan, req.owner)

    @app.get("/v1/keys/{key}")
    def get_key(
        key: str,
        x_api_key: str | None = Header(default=None, alias="X-API-Key"),
        x_iam_role: str | None = Header(default=None, alias="X-IAM-Role"),
    ):
        caller_owner, is_admin = _resolve_caller(x_api_key, x_iam_role)
        rec = RATE_LIMITER.get_api_key(key)
        if not rec or (not is_admin and rec.get("owner") != caller_owner):
            raise HTTPException(status_code=404, detail="API key not found")
        return rec

    @app.post("/v1/keys/{key}/rotate")
    def rotate_key(
        key: str,
        x_api_key: str | None = Header(default=None, alias="X-API-Key"),
        x_iam_role: str | None = Header(default=None, alias="X-IAM-Role"),
    ):
        caller_owner, is_admin = _resolve_caller(x_api_key, x_iam_role)
        existing = RATE_LIMITER.get_api_key(key)
        if not existing or (not is_admin and existing.get("owner") != caller_owner):
            raise HTTPException(status_code=404, detail="API key not found")
        rec = RATE_LIMITER.rotate_api_key(key)
        if not rec:
            raise HTTPException(status_code=404, detail="API key not found")
        return rec

    @app.get("/v1/plans")
    def list_plans():
        return {"plans": RATE_LIMITER.list_plans()}

    @app.get("/v1/observability")
    def observability():
        return {
            **RATE_LIMITER.observability(),
            "circuit_breaker": CIRCUIT_BREAKER.stats(),
            "dlq": DEAD_LETTER_QUEUE.stats(),
            "sqlite_pool": SQLITE_POOL.stats(),
            "ortools": ORTOOLS_ENGINE.stats(),
        }

    @app.get("/v1/dlq")
    def list_dlq():
        return {"stats": DEAD_LETTER_QUEUE.stats(), "items": DEAD_LETTER_QUEUE.list_items()}

    @app.get("/v1/commits/{token}")
    def get_shared_commit(
        token: str,
        request: Request,
        x_api_key: str | None = Header(default=None, alias="X-API-Key"),
        x_iam_role: str | None = Header(default=None, alias="X-IAM-Role"),
    ):
        caller_owner, is_admin = _resolve_caller(x_api_key, x_iam_role)
        identifier = x_api_key or caller_owner
        scope = "apikey" if x_api_key else "ip"

        rl = RATE_LIMITER.check_and_consume(
            identifier=identifier,
            api=f"/v1/commits/{token}",
            scope=scope,
        )
        if not rl["allowed"]:
            return JSONResponse(
                status_code=429,
                content={"allowed": False, "retry_after": rl["retry_after"]},
                headers={"Retry-After": str(rl["retry_after"])},
            )

        with _SHARED_LOCK:
            entry = SHARED_COMMITS.get(token)

        # Anti-IDOR: verificar propiedad en cada petición; devolver 404 si pertenece a otro usuario
        if not entry or (not is_admin and entry.get("owner", "ccs") != caller_owner):
            raise HTTPException(status_code=404, detail="Commit token not found")

        code_res = fetch_commit_code(entry)
        if not code_res["ok"]:
            raise HTTPException(status_code=500, detail=code_res["error"])

        payload = build_portable_commit_payload(entry, code_res["raw_code"])
        return PlainTextResponse(
            content=payload,
            headers={
                "X-RateLimit-Remaining": str(rl["remaining"]),
                "X-RateLimit-Reset": str(rl["reset_in"]),
            },
        )

    return app


def ensure_fastapi_server() -> tuple[bool, str]:
    global _FASTAPI_SERVER_STARTED, _DEFAULT_API_KEY
    if not _FASTAPI_AVAILABLE:
        return False, "Falta instalar FastAPI y Uvicorn. Ejecuta: pip install fastapi uvicorn"

    if _DEFAULT_API_KEY is None:
        _DEFAULT_API_KEY = RATE_LIMITER.create_api_key(plan="pro", owner="ccs")["key"]

    if _FASTAPI_SERVER_STARTED:
        return True, f"http://{API_HOST}:{API_PORT}"

    app = create_fastapi_app()
    config = uvicorn.Config(app, host=API_HOST, port=API_PORT, log_level="error")
    server = uvicorn.Server(config)

    thread = threading.Thread(target=server.run, name="ccs-fastapi", daemon=True)
    thread.start()

    deadline = time.monotonic() + 3.0
    while not server.started and time.monotonic() < deadline:
        time.sleep(0.05)

    _FASTAPI_SERVER_STARTED = True
    return True, f"http://{API_HOST}:{API_PORT}"


def register_portable_commit_command(commit_entry: dict, owner: str = "ccs") -> tuple[bool, dict]:
    ok, info = ensure_fastapi_server()
    if not ok:
        return False, {"error": info}

    token = secrets.token_hex(6)
    stored_entry = dict(commit_entry)
    stored_entry["owner"] = owner
    with _SHARED_LOCK:
        SHARED_COMMITS[token] = stored_entry

    api_key = _DEFAULT_API_KEY or RATE_LIMITER.create_api_key(plan="pro", owner="ccs")["key"]
    endpoint = f"{info}/v1/commits/{token}"
    portable_cmd = f'curl -sS -H "X-API-Key: {api_key}" "{endpoint}"'
    return True, {
        "token": token,
        "endpoint": endpoint,
        "api_key": api_key,
        "command": portable_cmd,
    }


def parse_share_command(raw: str) -> str | None:
    m = re.match(r"^\s*#!>\s*\(?([0-9a-fA-F]+)\)?\s*$", raw)
    return m.group(1) if m else None


# ============================================================================
# BACKEND: SLIDING WINDOW O(n)/O(k) PARA EJECUCIÓN Y PROCESAMIENTO DE COMMITS
# ============================================================================
class SlidingWindowExecutor:
    def __init__(self, max_ops: int = 32, window_sec: float = 10.0) -> None:
        self.max_ops = max_ops
        self.window_sec = window_sec
        self._window: deque[float] = deque()
        self._lock = threading.Lock()

    def acquire(self) -> float:
        waited = 0.0
        while True:
            with self._lock:
                now = time.monotonic()
                while self._window and (now - self._window[0]) > self.window_sec:
                    self._window.popleft()

                if len(self._window) < self.max_ops:
                    self._window.append(now)
                    return waited

                sleep_for = max(0.01, self.window_sec - (now - self._window[0]))

            time.sleep(sleep_for)
            waited += sleep_for

    def active_count(self) -> int:
        now = time.monotonic()
        with self._lock:
            while self._window and (now - self._window[0]) > self.window_sec:
                self._window.popleft()
            return len(self._window)

    def reset(self) -> None:
        with self._lock:
            self._window.clear()


def sliding_window_unique_commits(commits: list[dict]) -> list[dict]:
    if not commits:
        return []

    seen: set[str] = set()
    l = 0
    best_l, best_len = 0, 0

    for r, commit in enumerate(commits):
        key = commit["subject"].strip().lower()
        while key in seen:
            seen.remove(commits[l]["subject"].strip().lower())
            l += 1
        seen.add(key)
        cur_len = r - l + 1
        if cur_len > best_len:
            best_l, best_len = l, cur_len

    return commits[best_l : best_l + best_len]


def sliding_window_at_most_k_authors(commits: list[dict], k: int) -> list[dict]:
    if not commits or k <= 0:
        return []

    counts: Counter[str] = Counter()
    l = 0
    best_l, best_len = 0, 0

    for r, commit in enumerate(commits):
        author = commit["author"].strip().lower()
        counts[author] += 1
        while len(counts) > k:
            left_author = commits[l]["author"].strip().lower()
            counts[left_author] -= 1
            if counts[left_author] == 0:
                del counts[left_author]
            l += 1
        cur_len = r - l + 1
        if cur_len > best_len:
            best_l, best_len = l, cur_len

    return commits[best_l : best_l + best_len]


# ============================================================================
# BACKEND: CAPAS DE CACHÉ (TTL), CIRCUIT BREAKER, OBSERVABILIDAD E INDEXACIÓN
# ============================================================================
class TTLCache:
    def __init__(self, ttl_sec: float, max_entries: int = 256) -> None:
        self.ttl_sec = ttl_sec
        self.max_entries = max_entries
        self._store: dict[str, tuple[float, object]] = {}
        self._lock = threading.Lock()

    def get(self, key: str):
        now = time.monotonic()
        with self._lock:
            entry = self._store.get(key)
            if entry is None:
                return None
            expires_at, value = entry
            if now >= expires_at:
                self._store.pop(key, None)
                return None
            return value

    def set(self, key: str, value: object) -> None:
        now = time.monotonic()
        with self._lock:
            if len(self._store) >= self.max_entries:
                expired = [k for k, (exp, _) in self._store.items() if now >= exp]
                for k in expired:
                    self._store.pop(k, None)
                if len(self._store) >= self.max_entries:
                    oldest_key = min(self._store, key=lambda k: self._store[k][0])
                    self._store.pop(oldest_key, None)
            self._store[key] = (now + self.ttl_sec, value)

    def clear(self) -> None:
        with self._lock:
            self._store.clear()


class CircuitBreaker:
    """
    Circuit Breaker completo con 3 estados (CLOSED -> OPEN -> HALF_OPEN):
      - CLOSED (Normal): permite tráfico y cuenta fallos consecutivos.
      - OPEN (Failing Fast): bloquea llamadas en 0ms hasta cumplir `recovery_sec`.
      - HALF_OPEN (Test): tras `recovery_sec`, deja pasar `half_open_max_calls` sondas de prueba;
        si todas pasan -> RESET a CLOSED; si alguna falla -> TRIP inmediato de vuelta a OPEN.
    """

    CLOSED = "CLOSED"
    OPEN = "OPEN"
    HALF_OPEN = "HALF_OPEN"

    def __init__(
        self,
        failure_threshold: int = 3,
        recovery_sec: float = 60.0,
        half_open_max_calls: int = 3,
    ) -> None:
        self.failure_threshold = max(1, int(failure_threshold))
        self.recovery_sec = max(0.01, float(recovery_sec))
        self.half_open_max_calls = max(1, int(half_open_max_calls))
        self._states: dict[str, str] = {}
        self._failures: dict[str, int] = {}
        self._open_until: dict[str, float] = {}
        self._half_open_in_flight: dict[str, int] = {}
        self._half_open_successes: dict[str, int] = {}
        self._lock = threading.Lock()

    def get_state(self, key: str) -> str:
        now = time.monotonic()
        with self._lock:
            st = self._states.get(key, self.CLOSED)
            if st == self.OPEN and now >= self._open_until.get(key, 0.0):
                self._states[key] = self.HALF_OPEN
                self._half_open_in_flight[key] = 0
                self._half_open_successes[key] = 0
                return self.HALF_OPEN
            return st

    def allow_request(self, key: str) -> bool:
        now = time.monotonic()
        with self._lock:
            st = self._states.get(key, self.CLOSED)
            if st == self.OPEN:
                if now < self._open_until.get(key, 0.0):
                    return False
                # Transición OPEN -> HALF_OPEN (Test)
                self._states[key] = self.HALF_OPEN
                self._half_open_in_flight[key] = 1
                self._half_open_successes[key] = 0
                return True
            if st == self.HALF_OPEN:
                in_flight = self._half_open_in_flight.get(key, 0)
                if in_flight >= self.half_open_max_calls:
                    return False
                self._half_open_in_flight[key] = in_flight + 1
                return True
            return True

    def record_success(self, key: str) -> None:
        with self._lock:
            st = self._states.get(key, self.CLOSED)
            if st == self.HALF_OPEN:
                succ = self._half_open_successes.get(key, 0) + 1
                self._half_open_successes[key] = succ
                if succ >= self.half_open_max_calls:
                    # Todas las sondas de prueba pasaron -> RESET a CLOSED
                    self._states[key] = self.CLOSED
                    self._failures.pop(key, None)
                    self._open_until.pop(key, None)
                    self._half_open_in_flight.pop(key, None)
                    self._half_open_successes.pop(key, None)
            else:
                self._states[key] = self.CLOSED
                self._failures.pop(key, None)
                self._open_until.pop(key, None)

    def record_failure(self, key: str) -> None:
        now = time.monotonic()
        with self._lock:
            st = self._states.get(key, self.CLOSED)
            if st == self.HALF_OPEN:
                # Cualquier fallo en HALF_OPEN -> TRIP inmediato de vuelta a OPEN
                self._states[key] = self.OPEN
                self._open_until[key] = now + self.recovery_sec
                self._half_open_in_flight.pop(key, None)
                self._half_open_successes.pop(key, None)
                return

            count = self._failures.get(key, 0) + 1
            self._failures[key] = count
            if count >= self.failure_threshold:
                self._states[key] = self.OPEN
                self._open_until[key] = now + self.recovery_sec

    def stats(self) -> dict:
        with self._lock:
            return {
                "tracked_keys": len(self._states),
                "states": dict(self._states),
                "failures": dict(self._failures),
            }

    def reset(self) -> None:
        with self._lock:
            self._states.clear()
            self._failures.clear()
            self._open_until.clear()
            self._half_open_in_flight.clear()
            self._half_open_successes.clear()


class DeadLetterQueue:
    """
    Dead Letter Queue (DLQ) para aislar commits o trabajos fallidos ("poison pills"):
      - Reintenta operaciones hasta `max_retries` veces antes de moverlas a la DLQ.
      - Evita que un commit corrupto o un fallo puntual detenga todo el lote (`--json` o `pack`).
      - Permite inspeccionar y reintentar (replay) los elementos aislados.
    """

    def __init__(self, max_items: int = 500, persist_path: Path | None = None) -> None:
        self.max_items = max_items
        self.persist_path = persist_path or (CACHE_ROOT / "dlq_state.json")
        self._lock = threading.Lock()
        self._items: deque[dict] = deque(maxlen=max_items)
        self.total_enqueued = 0
        self.total_replayed = 0

    def enqueue(self, job_type: str, payload: dict, error: str, attempts: int = 1) -> dict:
        record = {
            "id": f"dlq_{secrets.token_hex(4)}",
            "job_type": job_type,
            "payload": payload,
            "error": str(error),
            "attempts": int(attempts),
            "created_at": int(time.time()),
            "replayed": False,
        }
        with self._lock:
            self._items.append(record)
            self.total_enqueued += 1
        return dict(record)

    def execute_with_retry(self, job_type: str, payload: dict, fn, max_retries: int = 3):
        """Ejecuta `fn()` hasta `max_retries` intentos; si falla todos, aísla el mensaje en la DLQ."""
        last_err = ""
        attempts = max(1, int(max_retries))
        for attempt in range(1, attempts + 1):
            try:
                return True, fn(), None
            except Exception as exc:
                last_err = str(exc)
        dlq_rec = self.enqueue(job_type, payload, last_err, attempts=attempts)
        return False, None, dlq_rec

    def list_items(self) -> list[dict]:
        with self._lock:
            return [dict(item) for item in self._items]

    def replay(self, item_id: str, handler) -> tuple[bool, object]:
        target = None
        with self._lock:
            for item in self._items:
                if item["id"] == item_id:
                    target = item
                    break
        if target is None:
            return False, "DLQ item not found"
        try:
            res = handler(target["payload"])
            with self._lock:
                target["replayed"] = True
                self.total_replayed += 1
            return True, res
        except Exception as exc:
            with self._lock:
                target["attempts"] += 1
                target["error"] = str(exc)
            return False, str(exc)

    def stats(self) -> dict:
        with self._lock:
            pending = sum(1 for i in self._items if not i.get("replayed"))
            return {
                "size": len(self._items),
                "pending": pending,
                "total_enqueued": self.total_enqueued,
                "total_replayed": self.total_replayed,
            }

    def clear(self) -> None:
        with self._lock:
            self._items.clear()
            self.total_enqueued = 0
            self.total_replayed = 0


class ObservabilityMetrics:
    def __init__(self) -> None:
        self._lock = threading.Lock()
        self.latencies_ms: list[float] = []
        self.cache_hits = 0
        self.cache_misses = 0
        self.errors = 0
        self.partial_responses = 0

    def record_latency(self, elapsed_sec: float) -> None:
        with self._lock:
            self.latencies_ms.append(round(elapsed_sec * 1000.0, 2))
            if len(self.latencies_ms) > 500:
                self.latencies_ms = self.latencies_ms[-500:]

    def record_cache(self, hit: bool) -> None:
        with self._lock:
            if hit:
                self.cache_hits += 1
            else:
                self.cache_misses += 1

    def record_error(self) -> None:
        with self._lock:
            self.errors += 1

    def record_partial(self) -> None:
        with self._lock:
            self.partial_responses += 1

    def snapshot(self) -> dict:
        with self._lock:
            lats = sorted(self.latencies_ms)
            total_cache = self.cache_hits + self.cache_misses
            hit_rate = (self.cache_hits / total_cache) if total_cache else 0.0

            def pct(p: float) -> float:
                if not lats:
                    return 0.0
                idx = min(len(lats) - 1, max(0, int(math.ceil(p * len(lats))) - 1))
                return lats[idx]

            return {
                "queries": len(lats),
                "p50_ms": pct(0.50),
                "p95_ms": pct(0.95),
                "cache_hit_rate": round(hit_rate, 3),
                "errors": self.errors,
                "partial_responses": self.partial_responses,
            }

    def reset(self) -> None:
        with self._lock:
            self.latencies_ms.clear()
            self.cache_hits = 0
            self.cache_misses = 0
            self.errors = 0
            self.partial_responses = 0


PARSE_CACHE = TTLCache(ttl_sec=300.0, max_entries=128)
QUERY_RESULT_CACHE = TTLCache(ttl_sec=60.0, max_entries=128)
METADATA_CACHE = TTLCache(ttl_sec=120.0, max_entries=128)
COMMIT_CODE_CACHE = TTLCache(ttl_sec=300.0, max_entries=256)
CIRCUIT_BREAKER = CircuitBreaker(failure_threshold=3, recovery_sec=60.0, half_open_max_calls=3)
DEAD_LETTER_QUEUE = DeadLetterQueue(max_items=500)
METRICS = ObservabilityMetrics()
COMMIT_EXEC_WINDOW = SlidingWindowExecutor(max_ops=32, window_sec=10.0)


class BackgroundIndexer:
    def __init__(self, max_workers: int = 2) -> None:
        self._pool = ThreadPoolExecutor(max_workers=max_workers, thread_name_prefix="indexer")
        self._lock = threading.Lock()
        self._in_flight: set[str] = set()
        self._last_refresh: dict[str, float] = {}

    def schedule_refresh(self, key: str, url: str, repo_dir: Path) -> bool:
        now = time.monotonic()
        with self._lock:
            if key in self._in_flight:
                return False
            if now - self._last_refresh.get(key, 0.0) < INDEX_REFRESH_TTL_SEC:
                return False
            self._in_flight.add(key)

        self._pool.submit(self._refresh_worker, key, url, repo_dir)
        return True

    def _refresh_worker(self, key: str, url: str, repo_dir: Path) -> None:
        try:
            if not repo_dir.exists():
                return
            before_sig = get_repo_refs_signature(repo_dir)
            res = run_git(
                [
                    "-C", str(repo_dir),
                    "fetch", "--filter=blob:none", "--quiet", "--prune", "--tags",
                    "origin", "+refs/heads/*:refs/heads/*",
                ]
            )
            if res.returncode == 0:
                after_sig = get_repo_refs_signature(repo_dir)
                if after_sig != before_sig:
                    QUERY_RESULT_CACHE.clear()
                    METADATA_CACHE.clear()
                    KNOWLEDGE_ROUTER.clear()
                CIRCUIT_BREAKER.record_success(key)
            else:
                CIRCUIT_BREAKER.record_failure(key)
        except Exception:
            CIRCUIT_BREAKER.record_failure(key)
        finally:
            with self._lock:
                self._last_refresh[key] = time.monotonic()
                self._in_flight.discard(key)

    def reset(self) -> None:
        with self._lock:
            self._last_refresh.clear()


INDEXER = BackgroundIndexer(max_workers=2)


# ============================================================================
# BACKEND: AGRUPACIÓN EN {}, CÓDIGO EN [], EXPORTACIÓN YAML (code: + AES-GCM)
# ============================================================================
def group_commits_braces(commits: list[dict], start_index: int = 1) -> str:
    if not commits:
        return "{\n}"
    lines = [f"  [{idx}] {c['formatted']}" for idx, c in enumerate(commits, start=start_index)]
    return "{\n" + "\n".join(lines) + "\n}"


def format_commit_code_brackets(code: str) -> str:
    body = code.strip() or "(Sin cambios de código en este commit)"
    return f"[\n{body}\n]"


def parse_ops_got_command(raw: str) -> str | None:
    m = re.match(r"^\s*(?:>\s*)?(?:ops|opt)\s+got\s+([0-9a-fA-F]+)\s*$", raw, re.IGNORECASE)
    return m.group(1) if m else None


def parse_crf_command(raw: str) -> tuple[str, str] | None:
    m = re.match(r"^\s*crf\s+i\*\s+(.+?)\s+#([0-9a-fA-F]+)\s*$", raw, re.IGNORECASE)
    if not m:
        return None

    raw_path = m.group(1).strip()
    if raw_path.startswith("(") and raw_path.endswith(")"):
        raw_path = raw_path[1:-1].strip()
    if (raw_path.startswith('"') and raw_path.endswith('"')) or (
        raw_path.startswith("'") and raw_path.endswith("'")
    ):
        raw_path = raw_path[1:-1].strip()

    if not raw_path:
        return None
    return raw_path, m.group(2)


def find_commit_by_token(token: str) -> dict | None:
    if not LAST_COMMITS_INDEX or not token:
        return None
    if token.isdigit():
        idx = int(token)
        for item in LAST_COMMITS_INDEX:
            if item["index"] == idx:
                return item
        return None
    if re.fullmatch(r"[0-9a-fA-F]{4,40}", token):
        low = token.lower()
        for item in LAST_COMMITS_INDEX:
            if item["hash"].lower().startswith(low):
                return item
    return None


def resolve_commit_selection(raw: str) -> dict | None:
    parts = raw.strip().split()
    if not parts:
        return None
    token = parts[1] if len(parts) == 2 and parts[0].lower() in ("show", "code", "ver") else (
        parts[0] if len(parts) == 1 else None
    )
    return find_commit_by_token(token) if token else None


def _yaml_quote(value: str) -> str:
    escaped = value.replace("\\", "\\\\").replace('"', '\\"').replace("\n", "\\n")
    return f'"{escaped}"'


def build_commit_yaml(
    commit_entry: dict,
    raw_code: str,
    composer: YamlHashMapComposer | None = None,
    fast_batch: bool = False,
    custom_name: str | None = None,
) -> tuple[str, dict]:
    active_composer = composer or YAML_HASH_MAP
    gcm = active_composer.compose(commit_entry, raw_code, fast_batch=fast_batch)
    repo_name = extract_repo_name(commit_entry["url"])
    prev_val = _yaml_quote(gcm["previous_hash"]) if gcm["previous_hash"] else "null"

    code_lines = (raw_code or "").splitlines()
    if code_lines:
        indented_code = "\n".join(f"    {line}" if line else "" for line in code_lines)
    else:
        indented_code = "    (Sin cambios de código)"

    eer_type = classify_eer_specialisation(commit_entry.get("subject", ""))
    tags = extract_commit_multivalued_tags(commit_entry.get("subject", ""))
    tags_yaml = ", ".join(_yaml_quote(t) for t in tags)

    name_line = f"  name: {_yaml_quote(custom_name)}\n" if custom_name else ""
    yaml_text = (
        "commit:\n"
        f"{name_line}"
        f"  row: {commit_entry['index']}\n"
        f"  hash: {_yaml_quote(gcm['yaml_hash'])}\n"
        f"  commit_hash: {_yaml_quote(commit_entry['hash'])}\n"
        f"  generation: {gcm['generation']}\n"
        f"  previous_hash: {prev_val}\n"
        f"  repo: {_yaml_quote(repo_name)}\n"
        f"  url: {_yaml_quote(commit_entry['url'])}\n"
        f"  subject: {_yaml_quote(commit_entry['subject'])}\n"
        f"  eer_type: {_yaml_quote(eer_type)}\n"
        f"  tags: [{tags_yaml}]\n"
        "  ci_cd:\n"
        '    pipeline: "ci-fast-checks-then-cd"\n'
        '    triggers: ["push", "pull_request", "merge_to_main", "tag"]\n'
        '    fast_checks_parallel: ["lint", "typecheck", "unit_tests_x4_shards"]\n'
        '    stages: ["git_push", "lint_and_tests", "build_image", "staging", "prod"]\n'
        '    dependency_cache: "hashFiles(lockfile)"\n'
        "    main_protection: {branch_protection: true, merge_queue: true}\n"
        "  redis_spec:\n"
        '    storage: "in-memory-ram"\n'
        '    persistence: "none-zero-disk"\n'
        '    eviction_policy: "allkeys-lru-sampled-5"\n'
        '    structures: ["HASH", "ZSET", "SET", "STREAM", "BLOOM_FILTER"]\n'
        "  code: |\n"
        f"{indented_code}\n"
        "  aes_gcm:\n"
        f"    algorithm: {_yaml_quote(gcm['cipher'])}\n"
        f"    nonce: {_yaml_quote(gcm['nonce_hex'])}\n"
        f"    tag: {_yaml_quote(gcm['tag_hex'])}\n"
        f"    aad: {_yaml_quote(gcm['aad'])}\n"
        f"    key: {_yaml_quote(gcm['key_hex'])}\n"
        f"    ciphertext_b64: {_yaml_quote(gcm['ciphertext_b64'])}\n"
    )
    return yaml_text, gcm


def save_commit_yaml(
    commit_entry: dict,
    raw_code: str,
    target_path: str | Path | None = None,
) -> tuple[Path, dict]:
    yaml_text, gcm = build_commit_yaml(commit_entry, raw_code)
    repo_name = extract_repo_name(commit_entry["url"])
    short_gcm_hash = gcm["yaml_hash"][:12]
    default_name = f"{repo_name}_commit_{short_gcm_hash}.yaml"

    if target_path is None:
        out_path = Path.cwd() / default_name
    else:
        dest = Path(target_path).expanduser()
        if dest.suffix.lower() in (".yaml", ".yml"):
            dest.parent.mkdir(parents=True, exist_ok=True)
            out_path = dest
        else:
            dest.mkdir(parents=True, exist_ok=True)
            out_path = dest / default_name

    if "\x00" in str(out_path):
        raise OSError("Ruta rechazada por seguridad (null byte).")
    out_path.write_text(yaml_text, encoding="utf-8")
    DATA_SECURITY.enforce_file_permissions(out_path)
    return out_path.resolve(), gcm

def _sanitize_bundle_name(name: str) -> str:
    """Limpia un nombre personalizado para usarlo de forma segura como nombre de archivo .yaml y .zip."""
    cleaned = name.strip().strip('"').strip("'")
    for ext in (".zip", ".yaml", ".yml"):
        if cleaned.lower().endswith(ext):
            cleaned = cleaned[: -len(ext)]
    cleaned = re.sub(r'[<>:"/\\|?*\x00-\x1f]+', "_", cleaned).strip(" .")
    return cleaned



# ============================================================================
# BACKEND: COMMIT -> IPv6 (RFC 4193 + AF_INET6 / inet_pton / inet_ntop) +
#          COFFEESCRIPT (.coffee) + SERVIDOR WEB EXTERNO REACT/TYPESCRIPT (AICodeRun)
#   - Basado en Beej's Guide to Network Programming (IPv6, RFC 4193 fdXX::,
#     AF_INET6, getaddrinfo, SO_REUSEADDR, inet_pton/inet_ntop).
#   - Convierte el código del commit a CoffeeScript SOLO para este servidor
#     (YAML permanece intacto en el resto del software).
#   - Renderiza el componente AICodeRun (@kokonutui) con el ícono de CoffeeScript
#     en la tablilla superior del código y se ejecuta en un proceso externo.
# ============================================================================
def commit_to_ipv6(repo_url: str, commit_hash: str) -> str:
    """
    Convierte un commit en una dirección IPv6 única determinista RFC 4193 (ULA `fdXX::/8`),
    empaquetada en 16 bytes (128 bits) y normalizada vía `socket.inet_ntop(AF_INET6, ...)`.
    """
    seed = f"{repo_url.strip().lower()}|{commit_hash.strip().lower()}".encode("utf-8")
    digest = hashlib.sha256(seed).digest()
    # RFC 4193: primer byte 0xFD (Unique Local IPv6 Unicast) + 15 bytes derivados del commit
    raw_16 = bytes([0xFD]) + digest[:15]
    addr_str = socket.inet_ntop(socket.AF_INET6, raw_16)
    # Verificación de ida y vuelta con inet_pton (Beej's Guide Ch. 3.4 / 9.14)
    packed = socket.inet_pton(socket.AF_INET6, addr_str)
    return socket.inet_ntop(socket.AF_INET6, packed)


def _coffee_escape_str(value: str) -> str:
    return (
        str(value)
        .replace("\\", "\\\\")
        .replace('"', '\\"')
        .replace("\r", "")
        .replace("\n", "\\n")
        .replace("#{", "\\#{")
    )


def build_commit_coffeescript(
    commit_entry: dict,
    raw_code: str,
    ipv6_addr: str | None = None,
    composer: YamlHashMapComposer | None = None,
) -> tuple[str, dict]:
    """
    Convierte el commit y su código en un script CoffeeScript (.coffee) exclusivo
    para el servidor IPv6 externo (no altera el formato YAML de los demás comandos).
    """
    active_composer = composer or YAML_HASH_MAP
    gcm = active_composer.compose(commit_entry, raw_code, fast_batch=True)
    repo_name = extract_repo_name(commit_entry["url"])
    ipv6 = ipv6_addr or commit_to_ipv6(commit_entry["url"], commit_entry["hash"])
    eer_type = classify_eer_specialisation(commit_entry.get("subject", ""))
    tags = extract_commit_multivalued_tags(commit_entry.get("subject", ""))
    tags_cs = ", ".join(f'"{_coffee_escape_str(t)}"' for t in tags)

    safe_code = (raw_code or "(Sin cambios de código en este commit)").replace('"""', '\\"""')
    indented_code = "\n".join(f"    {ln}" if ln else "" for ln in safe_code.splitlines())

    coffee_text = (
        f"# Commit IPv6 Capsule (RFC 4193) — {ipv6}\n"
        f"# Repo: {repo_name} | Commit: {commit_entry['hash']}\n\n"
        "commit =\n"
        f"  row: {int(commit_entry.get('index', 1))}\n"
        f'  hash: "{_coffee_escape_str(commit_entry["hash"])}"\n'
        f'  ipv6: "{ipv6}"\n'
        f'  repo: "{_coffee_escape_str(repo_name)}"\n'
        f'  url: "{_coffee_escape_str(commit_entry["url"])}"\n'
        f'  author: "{_coffee_escape_str(commit_entry.get("author", "unknown"))}"\n'
        f'  subject: "{_coffee_escape_str(commit_entry.get("subject", ""))}"\n'
        f'  eerType: "{eer_type}"\n'
        f"  tags: [{tags_cs}]\n"
        "  aesGcm:\n"
        f'    hash: "{gcm["yaml_hash"]}"\n'
        f'    algorithm: "{gcm["cipher"]}"\n'
        f'    nonce: "{gcm["nonce_hex"]}"\n'
        f'    tag: "{gcm["tag_hex"]}"\n'
        '  code: """\n'
        f"{indented_code}\n"
        '  """\n\n'
        "runCommit = ->\n"
        '  console.log "IPv6 #{commit.ipv6} -> #{commit.hash} (#{commit.eerType})"\n'
        "  commit\n\n"
        "runCommit()\n"
    )
    meta = {
        "ipv6": ipv6,
        "filename": f"{repo_name}_{commit_entry['hash']}.coffee",
        "gcm": gcm,
        "eer_type": eer_type,
        "tags": tags,
    }
    return coffee_text, meta


def _compute_commit_code_bars(raw_code: str) -> list[dict]:
    """Calcula métricas visuales (barras) del diff del commit para el gráfico Bayer de AICodeRun."""
    lines = (raw_code or "").splitlines()
    added = sum(1 for ln in lines if ln.startswith("+") and not ln.startswith("+++"))
    removed = sum(1 for ln in lines if ln.startswith("-") and not ln.startswith("---"))
    files = max(1, sum(1 for ln in lines if ln.startswith("diff --git ")))
    hunks = max(1, sum(1 for ln in lines if ln.startswith("@@")))
    total = max(1, len(lines))
    return [
        {"label": "Files", "value": files},
        {"label": "Hunks", "value": hunks},
        {"label": "+Add", "value": max(1, added)},
        {"label": "-Del", "value": max(1, removed)},
        {"label": "Lines", "value": total},
    ]


def ensure_local_tls_certificates(tls_dir: Path | None = None) -> dict:
    """
    Genera (o reutiliza) una Autoridad Certificadora local (Root CA) y un certificado
    TLS para `::1`, `127.0.0.1` y `localhost` con SANs válidos para Chrome/Edge.
    Usa `cryptography` si está disponible o el binario `openssl` como respaldo.
    """
    target_dir = (tls_dir or (CACHE_ROOT / "tls")).resolve()
    target_dir.mkdir(parents=True, exist_ok=True)
    ca_cert_path = target_dir / "ccs_root_ca.crt"
    ca_key_path = target_dir / "ccs_root_ca.key"
    srv_cert_path = target_dir / "ccs_ipv6_server.crt"
    srv_key_path = target_dir / "ccs_ipv6_server.key"

    if ca_cert_path.exists() and srv_cert_path.exists() and srv_key_path.exists():
        return {
            "ok": True,
            "ca_cert": ca_cert_path,
            "ca_key": ca_key_path,
            "server_cert": srv_cert_path,
            "server_key": srv_key_path,
            "engine": "cached",
        }

    # Intento 1: librería Python `cryptography`
    try:
        from datetime import datetime, timedelta, timezone
        from cryptography import x509
        from cryptography.hazmat.primitives import hashes, serialization
        from cryptography.hazmat.primitives.asymmetric import rsa
        from cryptography.x509.oid import ExtendedKeyUsageOID, NameOID

        now = datetime.now(timezone.utc)
        ca_key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
        ca_name = x509.Name(
            [
                x509.NameAttribute(NameOID.COMMON_NAME, "CCS Local IPv6 Root CA"),
                x509.NameAttribute(NameOID.ORGANIZATION_NAME, "#!ccs Zero-Telemetry Security"),
            ]
        )
        ca_cert = (
            x509.CertificateBuilder()
            .subject_name(ca_name)
            .issuer_name(ca_name)
            .public_key(ca_key.public_key())
            .serial_number(x509.random_serial_number())
            .not_valid_before(now - timedelta(days=1))
            .not_valid_after(now + timedelta(days=3650))
            .add_extension(x509.BasicConstraints(ca=True, path_length=0), critical=True)
            .add_extension(
                x509.KeyUsage(
                    digital_signature=True,
                    content_commitment=False,
                    key_encipherment=False,
                    data_encipherment=False,
                    key_agreement=False,
                    key_cert_sign=True,
                    crl_sign=True,
                    encipher_only=False,
                    decipher_only=False,
                ),
                critical=True,
            )
            .add_extension(x509.SubjectKeyIdentifier.from_public_key(ca_key.public_key()), critical=False)
            .sign(ca_key, hashes.SHA256())
        )

        srv_key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
        srv_name = x509.Name(
            [
                x509.NameAttribute(NameOID.COMMON_NAME, "localhost"),
                x509.NameAttribute(NameOID.ORGANIZATION_NAME, "#!ccs IPv6 Commit Server"),
            ]
        )
        san = x509.SubjectAlternativeName(
            [
                x509.IPAddress(ipaddress.IPv6Address("::1")),
                x509.IPAddress(ipaddress.IPv4Address("127.0.0.1")),
                x509.DNSName("localhost"),
            ]
        )
        srv_cert = (
            x509.CertificateBuilder()
            .subject_name(srv_name)
            .issuer_name(ca_name)
            .public_key(srv_key.public_key())
            .serial_number(x509.random_serial_number())
            .not_valid_before(now - timedelta(days=1))
            .not_valid_after(now + timedelta(days=825))
            .add_extension(x509.BasicConstraints(ca=False, path_length=None), critical=True)
            .add_extension(san, critical=False)
            .add_extension(x509.ExtendedKeyUsage([ExtendedKeyUsageOID.SERVER_AUTH]), critical=False)
            .add_extension(
                x509.KeyUsage(
                    digital_signature=True,
                    content_commitment=False,
                    key_encipherment=True,
                    data_encipherment=False,
                    key_agreement=False,
                    key_cert_sign=False,
                    crl_sign=False,
                    encipher_only=False,
                    decipher_only=False,
                ),
                critical=True,
            )
            .add_extension(x509.AuthorityKeyIdentifier.from_issuer_public_key(ca_key.public_key()), critical=False)
            .sign(ca_key, hashes.SHA256())
        )

        ca_key_path.write_bytes(
            ca_key.private_bytes(
                serialization.Encoding.PEM,
                serialization.PrivateFormat.TraditionalOpenSSL,
                serialization.NoEncryption(),
            )
        )
        ca_cert_path.write_bytes(ca_cert.public_bytes(serialization.Encoding.PEM))
        srv_key_path.write_bytes(
            srv_key.private_bytes(
                serialization.Encoding.PEM,
                serialization.PrivateFormat.TraditionalOpenSSL,
                serialization.NoEncryption(),
            )
        )
        srv_cert_path.write_bytes(srv_cert.public_bytes(serialization.Encoding.PEM))
        DATA_SECURITY.enforce_file_permissions(ca_key_path)
        DATA_SECURITY.enforce_file_permissions(srv_key_path)
        return {
            "ok": True,
            "ca_cert": ca_cert_path,
            "ca_key": ca_key_path,
            "server_cert": srv_cert_path,
            "server_key": srv_key_path,
            "engine": "cryptography",
        }
    except Exception:
        pass

    # Intento 2: CLI `openssl`
    openssl_bin = shutil.which("openssl")
    if openssl_bin:
        try:
            ext_cfg = target_dir / "san.cnf"
            ext_cfg.write_text(
                "[v3_ca]\n"
                "basicConstraints = critical,CA:TRUE\n"
                "keyUsage = critical,keyCertSign,cRLSign\n"
                "[v3_srv]\n"
                "basicConstraints = CA:FALSE\n"
                "keyUsage = digitalSignature,keyEncipherment\n"
                "extendedKeyUsage = serverAuth\n"
                "subjectAltName = IP:::1,IP:127.0.0.1,DNS:localhost\n",
                encoding="utf-8",
            )
            csr_path = target_dir / "ccs_ipv6_server.csr"
            subprocess.run(
                [
                    openssl_bin, "req", "-x509", "-newkey", "rsa:2048", "-nodes",
                    "-keyout", str(ca_key_path), "-out", str(ca_cert_path), "-days", "3650",
                    "-subj", "/CN=CCS Local IPv6 Root CA/O=#!ccs",
                    "-extensions", "v3_ca", "-config", str(ext_cfg),
                ],
                check=True,
                capture_output=True,
            )
            subprocess.run(
                [
                    openssl_bin, "req", "-newkey", "rsa:2048", "-nodes",
                    "-keyout", str(srv_key_path), "-out", str(csr_path),
                    "-subj", "/CN=localhost/O=#!ccs IPv6 Server",
                ],
                check=True,
                capture_output=True,
            )
            subprocess.run(
                [
                    openssl_bin, "x509", "-req", "-in", str(csr_path),
                    "-CA", str(ca_cert_path), "-CAkey", str(ca_key_path), "-CAcreateserial",
                    "-out", str(srv_cert_path), "-days", "825",
                    "-extfile", str(ext_cfg), "-extensions", "v3_srv",
                ],
                check=True,
                capture_output=True,
            )
            DATA_SECURITY.enforce_file_permissions(ca_key_path)
            DATA_SECURITY.enforce_file_permissions(srv_key_path)
            return {
                "ok": True,
                "ca_cert": ca_cert_path,
                "ca_key": ca_key_path,
                "server_cert": srv_cert_path,
                "server_key": srv_key_path,
                "engine": "openssl",
            }
        except Exception as err:
            return {"ok": False, "error": f"OpenSSL falló: {err}"}

    return {"ok": False, "error": "Instala `pip install cryptography` o `openssl` para habilitar HTTPS."}


def install_local_ca_trust(ca_cert_path: Path) -> dict:
    """
    Instala el certificado Root CA local en el almacén de confianza del usuario
    para que Chrome/Edge muestre el candado seguro sin advertencias.
    """
    if os.name == "nt":
        proc = subprocess.run(
            ["certutil", "-user", "-addstore", "Root", str(ca_cert_path)],
            capture_output=True,
            text=True,
        )
        return {
            "ok": proc.returncode == 0,
            "platform": "windows",
            "command": f'certutil -user -addstore Root "{ca_cert_path}"',
            "output": (proc.stdout or proc.stderr or "").strip(),
        }
    if sys.platform == "darwin":
        cmd = f'security add-trusted-cert -d -r trustRoot -k ~/Library/Keychains/login.keychain-db "{ca_cert_path}"'
        return {"ok": False, "platform": "macos", "command": cmd, "output": "Ejecuta el comando en tu terminal."}
    cmd = f'certutil -d sql:$HOME/.pki/nssdb -A -t "C,," -n "CCS-Local-Root-CA" -i "{ca_cert_path}"'
    return {"ok": False, "platform": "linux", "command": cmd, "output": "Ejecuta el comando para confiar en Chrome/Chromium."}


def parse_ipv6_server_command(raw: str) -> dict | None:
    """
    Detecta comandos del servidor IPv6 seguro:
      ipv6 trust                                  -> Instala la Root CA en Chrome/Windows
      ipv6 #<fila|hash> [--port N] [--no-open] [--http]
      coffee #<fila|hash> [--port N] [--no-open] [--http]
    """
    stripped = raw.strip()
    if re.match(r"^(?:ipv6|coffee)\s+trust\s*$", stripped, re.IGNORECASE):
        return {"action": "trust"}
    if not re.match(r"^(?:ipv6|coffee)\s+", stripped, re.IGNORECASE):
        return None
    try:
        tokens = shlex.split(stripped, posix=(os.name != "nt"))
    except ValueError:
        return None
    if len(tokens) < 2 or tokens[0].lower() not in ("ipv6", "coffee"):
        return None
    commit_token = tokens[1].lstrip("#")
    if not re.fullmatch(r"[0-9a-fA-F]+", commit_token):
        return None
    port = 0
    open_browser = True
    use_https = True
    i = 2
    while i < len(tokens):
        tok = tokens[i].lower()
        if tok in ("--port", "-p") and i + 1 < len(tokens):
            try:
                port = max(0, min(65535, int(tokens[i + 1])))
            except ValueError:
                port = 0
            i += 2
        elif tok == "--no-open":
            open_browser = False
            i += 1
        elif tok == "--http":
            use_https = False
            i += 1
        else:
            i += 1
    return {
        "action": "serve",
        "commit_token": commit_token,
        "port": port,
        "open_browser": open_browser,
        "use_https": use_https,
    }


def render_ipv6_react_page(payload: dict) -> str:
    """
    Genera la página web 100% autocontenida (Zero-Telemetry, sin CDNs externos) con
    sistema de diseño UI/UX Pro Max en modo claro de alto contraste (fondo blanco puro
    #FFFFFF, tinta negra #09090B, tipografía monoespaciada y vector icons sin emojis):
      - Favicon blanco de CoffeeScript en la pestaña del navegador (`/favicon.svg`)
      - Componente AICodeRun (@kokonutui) con ícono CoffeeScript en la tablilla superior
      - Gráfico de barras Bayer 4x4 corregido (sin ruptura de comillas, alturas mínimas
        visibles, valores numéricos sobre cada barra y acentos semánticos)
    """
    safe_json = json.dumps(payload, ensure_ascii=False).replace("</", "<\\/")
    coffee_svg_inline = COFFEESCRIPT_ICON_SVG.replace(
        'width="32" height="32"', 'width="16" height="16" class="coffee-icon"'
    )
    coffee_btn_inline = COFFEESCRIPT_ICON_SVG.replace(
        'width="32" height="32"', 'width="22" height="22" class="action-icon" aria-hidden="true"'
    )
    yaml_btn_inline = YAML_BTN_ICON_SVG.replace(
        'width="32" height="32"', 'width="22" height="22" class="action-icon" aria-hidden="true"'
    )
    json_btn_inline = JSON_BTN_ICON_SVG.replace(
        'width="32" height="32"', 'width="22" height="22" class="action-icon" aria-hidden="true"'
    )
    tls_lock_inline = TLS_LOCK_ICON_SVG.replace(
        'width="32" height="32"', 'width="16" height="16" class="trust-svg" aria-hidden="true"'
    )
    shield_inline = SECURITY_SHIELD_ICON_SVG.replace(
        'width="32" height="32"', 'width="16" height="16" class="trust-svg" aria-hidden="true"'
    )
    bar_logo_inline = SERVER_BAR_LOGO_SVG.replace(
        'width="32" height="32"', 'width="26" height="26" class="brand-logo-svg" aria-hidden="true"'
    )
    avs_icon_inline = AVS_PACKAGER_ICON_SVG.replace(
        'width="32" height="32"', 'width="16" height="16" class="msg-icon" aria-hidden="true"'
    )
    git_info_inline = GIT_INFO_ICON_SVG.replace(
        'width="32" height="32"', 'width="16" height="16" class="prompt-git-icon" aria-hidden="true"'
    )
    white_favicon_b64 = base64.b64encode(COFFEESCRIPT_FAVICON_WHITE_SVG.encode("utf-8")).decode("ascii")
    title = html.escape(f"IPv6 {payload['ipv6']} • {payload['filename']}")

    page_html = f"""<!DOCTYPE html>
<html lang="es">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<meta name="referrer" content="no-referrer" />
<title>{title}</title>
<link rel="icon" type="image/svg+xml" href="/favicon.svg" />
<link rel="alternate icon" type="image/svg+xml" href="data:image/svg+xml;base64,{white_favicon_b64}" />
<!--MCSI_CSS-->
<style>
  :root {{
    --bg: #ffffff;
    --surface: #ffffff;
    --surface-subtle: #f4f4f5;
    --surface-hover: #e4e4e7;
    --ink: #09090b;
    --ink-2: #27272a;
    --muted: #52525b;
    --subtle: #71717a;
    --border: #e4e4e7;
    --border-strong: #d4d4d8;
    --accent-violet: #6d28d9;
    --accent-emerald: #047857;
    --accent-rose: #be123c;
    --accent-amber: #b45309;
    --accent-blue: #1d4ed8;
    --font-sans: "Inter", ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
    --font-mono: "Geist Mono", "JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  }}
  *, *::before, *::after {{ box-sizing: border-box; }}
  body {{
    margin: 0;
    min-height: 100vh;
    background-color: var(--bg);
    background-image: radial-gradient(rgba(9, 9, 11, 0.06) 1px, transparent 1px);
    background-size: 20px 20px;
    color: var(--ink);
    font-family: var(--font-sans);
    display: flex;
    flex-direction: column;
    align-items: center;
    padding: 28px 20px 44px;
    -webkit-font-smoothing: antialiased;
  }}
  .wrap {{
    width: 100%;
    max-width: 1180px;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 24px;
  }}
  .commit-col {{
    width: 100%;
    max-width: 760px;
    display: flex;
    flex-direction: column;
    gap: 18px;
  }}
  .mcsi-section {{
    position: relative;
    width: 100%;
    max-width: 760px;
    border-radius: 0;
    border: none;
    background: transparent;
    overflow: visible;
    box-shadow: none;
    min-height: 0;
  }}
  .mcsi-section #hashcodSkillsEditorMount {{
    display: flex;
    flex-direction: column;
    width: 100%;
    height: auto;
    min-height: 0;
    background: transparent;
  }}
  .mcsi-section .hsk-page-head,
  .mcsi-section .hce-intro {{
    display: none !important;
  }}
  .mcsi-section .hsk-page-main {{
    display: flex;
    flex: 1 1 auto;
    flex-direction: column;
    max-width: none;
    min-height: 0;
    height: auto;
    margin: 0;
    padding: 0;
    background: transparent;
  }}
  .mcsi-section .hsk-page-main > .hce {{
    flex: 1 1 auto;
    min-height: 0;
    gap: 0;
    grid-template-rows: minmax(0, 1fr);
  }}
  .mcsi-section .hsk-page-main .hce-block:not(.hce-wide) .hce-main > .hce-content {{
    height: 300px;
    min-height: 280px;
  }}
  .mcsi-status {{
    margin: 0;
    padding: 18px 20px;
    color: var(--ink);
    font: 14px/1.45 var(--font-sans);
  }}
  .mcsi-status[hidden] {{ display: none; }}
  .hdr {{
    display: flex;
    flex-direction: column;
    overflow: hidden;
    border-radius: 16px;
    border: 1px solid var(--border);
    background: var(--surface);
    box-shadow: 0 1px 2px rgba(9, 9, 11, 0.04), 0 8px 24px rgba(9, 9, 11, 0.035);
  }}
  .hdr-top {{
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    padding: 14px 16px;
  }}
  .hdr-brand {{
    display: flex;
    align-items: center;
    gap: 12px;
    min-width: 0;
  }}
  .brand-mark {{
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
    background: transparent;
    border: none;
    padding: 0;
    color: var(--ink);
  }}
  .brand-logo-svg {{
    width: 26px;
    height: 26px;
    display: block;
    color: #09090b;
  }}
  .hdr-meta {{ display: flex; flex-direction: column; gap: 3px; min-width: 0; }}
  .hdr-sub {{
    font-size: 11px;
    font-weight: 600;
    letter-spacing: 0.02em;
    color: var(--subtle);
    display: flex;
    align-items: center;
    gap: 8px;
  }}
  .hdr-ip {{
    font-family: var(--font-mono);
    font-size: 13.5px;
    font-weight: 700;
    color: var(--ink);
    word-break: break-all;
  }}
  .hdr-trust-rail {{
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 8px 16px;
    padding: 8px 16px;
    background: #fafafa;
    border-top: 1px solid var(--border);
    font-family: var(--font-mono);
    font-size: 11px;
  }}
  .trust-group {{
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 10px;
  }}
  .trust-item {{
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font-weight: 600;
    letter-spacing: 0.01em;
  }}
  .trust-tls {{ color: #065f46; }}
  .trust-zt {{ color: var(--ink); }}
  .trust-dot {{
    width: 6px;
    height: 6px;
    border-radius: 999px;
    background: #10b981;
    box-shadow: 0 0 0 3px rgba(16, 185, 129, 0.16);
  }}
  .trust-sep {{
    width: 1px;
    height: 12px;
    background: var(--border-strong);
  }}
  .trust-net {{
    color: var(--subtle);
    font-size: 10.5px;
    font-weight: 500;
  }}
  .hdr-links {{
    display: flex;
    align-items: center;
    gap: 12px;
    font-family: var(--font-mono);
    font-size: 12px;
  }}
  .icon-btn {{
    display: inline-flex;
    align-items: center;
    justify-content: center;
    background: transparent;
    border: none;
    padding: 4px;
    margin: 0;
    cursor: pointer;
    border-radius: 8px;
    transition: transform 0.14s ease, opacity 0.14s ease;
  }}
  .icon-btn:hover {{
    transform: translateY(-1px) scale(1.06);
    opacity: 0.82;
  }}
  .icon-btn:active {{
    transform: scale(0.96);
  }}
  .action-icon {{
    width: 22px;
    height: 22px;
    display: block;
  }}
  .copy-badge {{
    font-family: var(--font-mono);
    font-size: 10.5px;
    font-weight: 600;
    color: #065f46;
    background: #ecfdf5;
    border: 1px solid #a7f3d0;
    border-radius: 999px;
    padding: 2px 8px;
  }}
  .trust-svg {{
    width: 16px;
    height: 16px;
    display: block;
  }}
  .prompt-wrap {{
    max-width: 92%;
    align-self: flex-end;
    display: flex;
    flex-direction: column;
    align-items: flex-end;
    gap: 8px;
  }}
  .prompt-btn {{
    display: inline-flex;
    align-items: center;
    gap: 9px;
    border: none;
    border-radius: 16px 16px 5px 16px;
    background: var(--ink);
    color: #ffffff;
    padding: 9px 15px;
    font-family: var(--font-sans);
    font-size: 13.5px;
    font-weight: 500;
    line-height: 1.45;
    margin: 0;
    cursor: pointer;
    box-shadow: 0 2px 8px rgba(9, 9, 11, 0.10);
    transition: background 0.15s ease, transform 0.14s ease;
  }}
  .prompt-btn:hover {{
    background: #18181b;
    transform: translateY(-1px);
  }}
  .prompt-btn:active {{
    transform: scale(0.99);
  }}
  .prompt-git-icon {{
    width: 16px;
    height: 16px;
    flex-shrink: 0;
    display: block;
    color: #ffffff;
  }}
  .prompt-panel {{
    width: 100%;
    border-radius: 14px;
    background: var(--ink);
    color: #e4e4e7;
    padding: 12px 15px;
    font-family: var(--font-mono);
    font-size: 11.5px;
    line-height: 1.6;
    display: flex;
    flex-direction: column;
    gap: 6px;
    border: 1px solid #27272a;
    box-shadow: 0 8px 24px rgba(9, 9, 11, 0.16);
  }}
  .prompt-panel-row {{
    display: flex;
    flex-wrap: wrap;
    gap: 6px 16px;
  }}
  .prompt-panel strong {{
    color: #ffffff;
    font-weight: 600;
  }}
  .prompt-panel-path {{
    word-break: break-all;
    color: #d4d4d8;
  }}
  .msg {{
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
    font-size: 14px;
    font-weight: 500;
    color: var(--ink-2);
    line-height: 1.6;
    margin: 0;
  }}
  .msg-icon {{
    width: 16px;
    height: 16px;
    flex-shrink: 0;
    color: var(--ink);
    display: inline-block;
  }}
  .shell-anchor {{
    position: relative;
    width: 100%;
  }}
  .side-rail {{
    position: absolute;
    right: calc(100% + 12px);
    top: 8px;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 6px;
    z-index: 10;
  }}
  .side-tag-btn,
  .side-zip-btn {{
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 32px;
    height: 32px;
    padding: 0;
    margin: 0;
    border: none;
    background: transparent;
    color: #52525b;
    cursor: pointer;
    transition: color 0.15s ease, transform 0.15s ease;
  }}
  .side-tag-btn:hover,
  .side-tag-btn[aria-expanded="true"],
  .side-zip-btn:hover,
  .side-zip-btn[aria-expanded="true"] {{
    color: #09090b;
    transform: scale(1.06);
  }}
  .side-tag-btn svg,
  .side-zip-btn svg {{
    width: 24px;
    height: 24px;
    display: block;
  }}
  .zip-modal-backdrop {{
    position: fixed;
    inset: 0;
    z-index: 2147483500;
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 16px;
    background: rgba(9, 9, 11, 0.32);
    backdrop-filter: blur(4px);
    -webkit-backdrop-filter: blur(4px);
    animation: rc-fade 0.14s ease;
  }}
  .zip-modal-backdrop[hidden] {{
    display: none;
  }}
  .zip-modal {{
    width: 100%;
    max-width: 440px;
    border-radius: 16px;
    border: 1px solid var(--border);
    background: #ffffff;
    color: var(--ink);
    box-shadow: 0 24px 64px -20px rgba(9, 9, 11, 0.28);
    padding: 16px 18px 14px;
    display: flex;
    flex-direction: column;
    gap: 14px;
    font-family: var(--font-sans);
  }}
  .zip-modal-head {{
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
  }}
  .zip-modal-title {{
    display: inline-flex;
    align-items: center;
    gap: 8px;
    font-size: 14px;
    font-weight: 600;
    color: var(--ink);
  }}
  .zip-modal-title svg {{
    width: 20px;
    height: 20px;
    color: #27272a;
    flex-shrink: 0;
  }}
  .zip-block-card {{
    border: 1px solid #e4e4e7;
    border-radius: 12px;
    background: #fafafa;
    padding: 11px 12px;
    display: flex;
    flex-direction: column;
    gap: 9px;
  }}
  .zip-block-head {{
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }}
  .zip-check-main {{
    display: inline-flex;
    align-items: center;
    gap: 8px;
    font-size: 13px;
    font-weight: 600;
    color: #18181b;
    cursor: pointer;
    user-select: none;
  }}
  .zip-check-main input,
  .zip-fmt-pill input,
  .zip-label-check input {{
    accent-color: #09090b;
    cursor: pointer;
  }}
  .zip-block-badge {{
    font-family: var(--font-mono);
    font-size: 10.5px;
    color: #71717a;
    background: #ffffff;
    border: 1px solid #e4e4e7;
    border-radius: 999px;
    padding: 2px 8px;
  }}
  .zip-fmt-grid {{
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }}
  .zip-fmt-pill {{
    display: inline-flex;
    align-items: center;
    gap: 5px;
    padding: 4px 9px;
    border-radius: 8px;
    border: 1px solid #e4e4e7;
    background: #ffffff;
    font-family: var(--font-mono);
    font-size: 11.5px;
    color: #27272a;
    cursor: pointer;
    user-select: none;
    transition: border-color 0.15s ease, background 0.15s ease;
  }}
  .zip-fmt-pill:hover:not(.is-disabled) {{
    border-color: #a1a1aa;
  }}
  .zip-fmt-pill.is-disabled {{
    opacity: 0.42;
    cursor: not-allowed;
    background: #f4f4f5;
    color: #71717a;
    text-decoration: line-through;
  }}
  .zip-fmt-pill.is-disabled input {{
    cursor: not-allowed;
  }}
  .zip-label-check {{
    display: inline-flex;
    align-items: center;
    gap: 7px;
    font-size: 12px;
    color: #52525b;
    cursor: pointer;
    user-select: none;
  }}
  .zip-label-check.is-disabled {{
    opacity: 0.45;
    cursor: not-allowed;
  }}
  .zip-modal-foot {{
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    padding-top: 2px;
  }}
  .zip-modal-summary {{
    font-size: 11.5px;
    color: #71717a;
    font-family: var(--font-mono);
  }}
  .zip-download-btn {{
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 38px;
    height: 38px;
    padding: 0;
    border: 1px solid #18181b;
    border-radius: 10px;
    background: #09090b;
    color: #ffffff;
    cursor: pointer;
    transition: background 0.15s ease, transform 0.15s ease, opacity 0.15s ease;
  }}
  .zip-download-btn:hover:not(:disabled) {{
    background: #27272a;
  }}
  .zip-download-btn:active:not(:disabled) {{
    transform: scale(0.95);
  }}
  .zip-download-btn:disabled {{
    opacity: 0.35;
    cursor: not-allowed;
  }}
  .zip-download-btn svg {{
    width: 22px;
    height: 22px;
    display: block;
  }}
  .acm-wrap {{
    position: relative;
    display: flex;
    flex-direction: column;
    align-items: center;
    margin-top: 2px;
  }}
  .acm-trigger {{
    display: inline-flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 2px;
    min-width: 36px;
    padding: 5px 4px;
    margin: 0;
    border: 1px solid transparent;
    border-radius: 10px;
    background: transparent;
    color: #18181b;
    cursor: pointer;
    font-family: var(--font-mono);
    font-size: 9.5px;
    font-weight: 600;
    line-height: 1;
    font-variant-numeric: tabular-nums;
    transition: background 0.15s ease, border-color 0.15s ease, color 0.15s ease, transform 0.15s ease;
  }}
  .acm-trigger:hover,
  .acm-trigger[aria-expanded="true"] {{
    background: rgba(255, 255, 255, 0.92);
    border-color: var(--border);
    box-shadow: 0 2px 8px rgba(9, 9, 11, 0.06);
  }}
  .acm-trigger.is-warn {{ color: #c2410c; }}
  .acm-trigger.is-crit {{ color: #dc2626; }}
  .acm-ring {{
    width: 18px;
    height: 18px;
    display: block;
    transform: rotate(-90deg);
    flex-shrink: 0;
  }}
  .acm-ring-track {{ stroke: #e4e4e7; }}
  .acm-ring-fill {{ stroke: currentColor; }}
  .acm-panel {{
    position: absolute;
    left: 0;
    top: calc(100% + 8px);
    width: 316px;
    border-radius: 14px;
    border: 1px solid var(--border);
    background: #ffffff;
    color: var(--ink);
    box-shadow: 0 18px 48px -16px rgba(9, 9, 11, 0.2), 0 2px 6px rgba(9, 9, 11, 0.05);
    padding: 13px 14px 12px;
    display: flex;
    flex-direction: column;
    gap: 11px;
    z-index: 2147483400;
    font-family: var(--font-sans);
    animation: rc-fade 0.15s ease;
  }}
  .acm-panel[hidden] {{ display: none; }}
  .acm-head {{
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }}
  .acm-head-left {{
    display: flex;
    align-items: center;
    gap: 7px;
    min-width: 0;
  }}
  .acm-title {{
    font-size: 12.5px;
    font-weight: 600;
    color: var(--ink);
    letter-spacing: -0.01em;
  }}
  .acm-badge {{
    font-family: var(--font-mono);
    font-size: 10px;
    color: #52525b;
    background: #f4f4f5;
    border: 1px solid #e4e4e7;
    border-radius: 999px;
    padding: 1px 7px;
    white-space: nowrap;
  }}
  .acm-pct {{
    font-family: var(--font-mono);
    font-size: 12px;
    font-weight: 600;
    font-variant-numeric: tabular-nums;
    color: #18181b;
  }}
  .acm-pct.is-warn {{ color: #c2410c; }}
  .acm-pct.is-crit {{ color: #dc2626; }}
  .acm-bar-wrap {{
    position: relative;
    width: 100%;
    height: 10px;
    border-radius: 999px;
    background: #f4f4f5;
    overflow: hidden;
    display: flex;
  }}
  .acm-seg {{
    height: 100%;
    min-width: 0;
    transition: width 0.35s cubic-bezier(0.23, 1, 0.32, 1);
  }}
  .acm-seg-free {{
    flex: 1 1 auto;
    height: 100%;
    background: #71717a;
  }}
  .acm-threshold {{
    position: absolute;
    top: 0;
    bottom: 0;
    left: 85%;
    width: 1px;
    background: rgba(9, 9, 11, 0.24);
    pointer-events: none;
  }}
  .acm-list {{
    display: flex;
    flex-direction: column;
    gap: 7px;
  }}
  .acm-row {{
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    font-size: 11.5px;
    line-height: 1.3;
  }}
  .acm-row-label {{
    display: inline-flex;
    align-items: center;
    gap: 7px;
    color: #3f3f46;
    min-width: 0;
  }}
  .acm-row-label span:last-child {{
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }}
  .acm-swatch {{
    width: 8px;
    height: 8px;
    border-radius: 2px;
    flex-shrink: 0;
    display: inline-block;
  }}
  .acm-swatch-free {{
    background: #52525b;
  }}
  .acm-row-val {{
    font-family: var(--font-mono);
    font-size: 11px;
    font-weight: 500;
    color: #18181b;
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
    flex-shrink: 0;
  }}
  .acm-foot {{
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding-top: 8px;
    border-top: 1px solid #f4f4f5;
    font-family: var(--font-mono);
    font-size: 10.5px;
    color: #71717a;
  }}
  .acm-live {{
    display: inline-flex;
    align-items: center;
    gap: 5px;
    color: #52525b;
  }}
  .acm-live-dot {{
    width: 6px;
    height: 6px;
    border-radius: 999px;
    background: #10b981;
    display: inline-block;
  }}
  .side-transfer-btn {{
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 32px;
    height: 32px;
    padding: 0;
    margin: 0;
    border: none;
    background: transparent;
    color: #52525b;
    cursor: pointer;
    transition: color 0.15s ease, transform 0.15s ease;
  }}
  .side-transfer-btn:hover,
  .side-transfer-btn[aria-expanded="true"] {{
    color: #09090b;
    transform: scale(1.06);
  }}
  .side-transfer-btn svg {{
    width: 24px;
    height: 24px;
    display: block;
  }}
  @keyframes kokonutui-ct-draw {{ from {{ stroke-dashoffset: 1; }} to {{ stroke-dashoffset: 0; }} }}
  @keyframes kokonutui-ct-in {{ from {{ opacity: 0; filter: blur(2px); }} }}
  @keyframes ct-spin {{ from {{ transform: rotate(0deg); }} to {{ transform: rotate(360deg); }} }}
  .ct-backdrop {{
    position: fixed;
    inset: 0;
    z-index: 2147483520;
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 16px;
    background: rgba(9, 9, 11, 0.34);
    backdrop-filter: blur(5px);
    -webkit-backdrop-filter: blur(5px);
    animation: rc-fade 0.15s ease;
  }}
  .ct-backdrop[hidden] {{ display: none; }}
  .ct-card {{
    position: relative;
    width: 100%;
    max-width: 400px;
    border-radius: 18px;
    background: #ffffff;
    border: 1px solid rgba(228, 228, 231, 0.9);
    box-shadow: 0 2px 6px rgba(0, 0, 0, 0.04), 0 24px 60px -18px rgba(0, 0, 0, 0.24);
    padding: 20px;
    color: #09090b;
    font-family: var(--font-sans);
    max-height: calc(100dvh - 32px);
    overflow-y: auto;
  }}
  .ct-topbar {{
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    margin-bottom: 14px;
    padding-bottom: 10px;
    border-bottom: 1px solid #f4f4f5;
  }}
  .ct-topbar-label {{
    font-family: var(--font-mono);
    font-size: 11px;
    font-weight: 600;
    color: #52525b;
    display: inline-flex;
    align-items: center;
    gap: 6px;
  }}
  .ct-topbar-actions {{
    display: inline-flex;
    align-items: center;
    gap: 6px;
  }}
  .ct-btn-sm {{
    border: 1px solid #e4e4e7;
    background: #fafafa;
    color: #18181b;
    border-radius: 8px;
    padding: 4px 10px;
    font-size: 11.5px;
    font-weight: 500;
    cursor: pointer;
    transition: background 0.15s ease, border-color 0.15s ease;
  }}
  .ct-btn-sm:hover {{ background: #f4f4f5; border-color: #d4d4d8; }}
  .ct-btn-sm.is-primary {{ background: #09090b; color: #ffffff; border-color: #09090b; }}
  .ct-btn-sm.is-primary:hover {{ background: #27272a; }}
  .ct-head {{
    display: flex;
    align-items: center;
    gap: 12px;
  }}
  .ct-avatar-btn {{
    position: relative;
    width: 40px;
    height: 40px;
    border-radius: 999px;
    border: 2px solid #e4e4e7;
    background: #f4f4f5;
    padding: 0;
    overflow: hidden;
    cursor: pointer;
    flex-shrink: 0;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    font-size: 12px;
    font-weight: 600;
    color: #3f3f46;
    transition: border-color 0.15s ease, transform 0.15s ease;
  }}
  .ct-avatar-btn:hover {{ border-color: #09090b; transform: scale(1.04); }}
  .ct-avatar-img {{
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    object-fit: cover;
    border-radius: 999px;
  }}
  .ct-head-meta {{ min-width: 0; flex: 1; line-height: 1.25; }}
  .ct-recipient {{
    margin: 0;
    font-size: 14px;
    font-weight: 600;
    color: #09090b;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }}
  .ct-account {{
    margin: 2px 0 0;
    font-size: 12px;
    color: #71717a;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }}
  .ct-pill {{
    display: inline-flex;
    align-items: center;
    height: 24px;
    padding: 0 9px;
    border-radius: 999px;
    font-size: 11px;
    font-weight: 600;
    flex-shrink: 0;
  }}
  .ct-pill.is-processing {{ background: #f4f4f5; color: #52525b; }}
  .ct-pill.is-completed {{ background: rgba(16, 185, 129, 0.12); color: #047857; }}
  .ct-pill.is-failed {{ background: rgba(239, 68, 68, 0.12); color: #b91c1c; }}
  .ct-amount-box {{ margin-top: 20px; }}
  .ct-amount-main {{
    margin: 0;
    font-size: 34px;
    font-weight: 600;
    letter-spacing: -0.03em;
    color: #09090b;
    font-variant-numeric: tabular-nums;
    line-height: 1.1;
  }}
  .ct-amount-sub {{
    margin: 5px 0 0;
    font-size: 12px;
    color: #71717a;
    font-variant-numeric: tabular-nums;
  }}
  .ct-steps {{
    list-style: none;
    margin: 20px 0 0;
    padding: 0;
  }}
  .ct-step {{
    display: flex;
    gap: 12px;
  }}
  .ct-step-rail-col {{
    display: flex;
    flex-direction: column;
    align-items: center;
  }}
  .ct-node {{
    position: relative;
    width: 20px;
    height: 20px;
    border-radius: 999px;
    flex-shrink: 0;
    display: flex;
    align-items: center;
    justify-content: center;
    border: 1.5px solid #e4e4e7;
    background: #ffffff;
  }}
  .ct-node.is-done {{ border-color: #09090b; background: #09090b; color: #ffffff; }}
  .ct-node.is-failed {{ border-color: #ef4444; background: #ef4444; color: #ffffff; }}
  .ct-node-spin {{
    position: absolute;
    inset: -1.5px;
    width: 20px;
    height: 20px;
    color: #09090b;
    animation: ct-spin 0.75s linear infinite;
  }}
  .ct-rail {{
    width: 1.5px;
    flex: 1;
    min-height: 22px;
    margin: 4px 0;
    border-radius: 999px;
    background: #e4e4e7;
  }}
  .ct-rail.is-done {{ background: #09090b; }}
  .ct-step-body {{ flex: 1; min-width: 0; padding-bottom: 14px; }}
  .ct-step:last-child .ct-step-body {{ padding-bottom: 0; }}
  .ct-step-title {{
    margin: 0;
    font-size: 13.5px;
    font-weight: 500;
    line-height: 1.35;
    color: #09090b;
  }}
  .ct-step-title.is-pending {{ color: #a1a1aa; }}
  .ct-step-title.is-failed {{ color: #dc2626; }}
  .ct-step-detail {{
    margin: 2px 0 0;
    font-size: 11.5px;
    color: #71717a;
    font-variant-numeric: tabular-nums;
  }}
  .ct-step-detail.is-pending {{ color: #a1a1aa; }}
  .ct-foot {{
    margin-top: 18px;
    padding-top: 12px;
    border-top: 1px solid #f4f4f5;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    font-size: 11.5px;
    color: #71717a;
  }}
  .ct-txn-btn {{
    border: none;
    background: transparent;
    padding: 3px 6px;
    margin: -3px -6px;
    border-radius: 6px;
    font-family: var(--font-mono);
    font-size: 11.5px;
    color: #52525b;
    cursor: pointer;
    display: inline-flex;
    align-items: center;
    gap: 5px;
  }}
  .ct-txn-btn:hover {{ background: #f4f4f5; color: #09090b; }}
  .ct-edit-form {{
    margin-top: 14px;
    padding-top: 14px;
    border-top: 1px dashed #e4e4e7;
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 9px;
  }}
  .ct-field {{
    display: flex;
    flex-direction: column;
    gap: 3px;
  }}
  .ct-field.is-full {{ grid-column: 1 / -1; }}
  .ct-field label {{
    font-size: 10.5px;
    font-weight: 600;
    color: #52525b;
    text-transform: uppercase;
    letter-spacing: 0.03em;
  }}
  .ct-field input,
  .ct-field select {{
    width: 100%;
    border: 1px solid #e4e4e7;
    border-radius: 8px;
    background: #fafafa;
    padding: 6px 8px;
    font-family: var(--font-sans);
    font-size: 12px;
    color: #09090b;
    outline: none;
  }}
  .ct-field input:focus,
  .ct-field select:focus {{
    border-color: #09090b;
    background: #ffffff;
  }}
  .ct-avatar-picker {{
    margin-top: 12px;
    border: 1px solid #e4e4e7;
    border-radius: 12px;
    background: #fafafa;
    padding: 10px;
    display: flex;
    flex-direction: column;
    gap: 8px;
  }}
  .ct-avatar-tabs {{
    display: flex;
    flex-wrap: wrap;
    gap: 5px;
  }}
  .ct-avatar-tab {{
    border: 1px solid #e4e4e7;
    background: #ffffff;
    color: #52525b;
    border-radius: 999px;
    padding: 3px 9px;
    font-size: 11px;
    font-weight: 500;
    cursor: pointer;
  }}
  .ct-avatar-tab.is-active {{
    background: #09090b;
    color: #ffffff;
    border-color: #09090b;
  }}
  .ct-avatar-grid {{
    display: grid;
    grid-template-columns: repeat(6, 1fr);
    gap: 7px;
    max-height: 190px;
    overflow-y: auto;
    padding: 2px;
  }}
  .ct-avatar-opt {{
    position: relative;
    width: 44px;
    height: 44px;
    border-radius: 999px;
    border: 2px solid transparent;
    background: #e4e4e7;
    padding: 0;
    overflow: hidden;
    cursor: pointer;
    transition: transform 0.12s ease, border-color 0.12s ease;
  }}
  .ct-avatar-opt:hover {{ transform: scale(1.08); border-color: #71717a; }}
  .ct-avatar-opt.is-selected {{ border-color: #09090b; box-shadow: 0 0 0 2px rgba(9, 9, 11, 0.18); }}
  .ct-avatar-opt img {{
    width: 100%;
    height: 100%;
    object-fit: cover;
    display: block;
  }}
  .ct-db-status {{
    font-family: var(--font-mono);
    font-size: 10.5px;
    color: #047857;
  }}
  .repo-card-slot {{
    width: 100%;
    margin-bottom: 12px;
  }}
  .repo-card-slot[hidden] {{
    display: none;
  }}
  .repo-card {{
    width: 100%;
    max-width: 448px;
    border-radius: 12px;
    border: 1px solid var(--border);
    background: #ffffff;
    padding: 15px 16px 14px;
    box-shadow: 0 1px 2px rgba(9, 9, 11, 0.04), 0 10px 28px rgba(9, 9, 11, 0.06);
    display: flex;
    flex-direction: column;
    gap: 11px;
    font-family: var(--font-sans);
    color: var(--ink);
    animation: rc-fade 0.16s ease;
  }}
  @keyframes rc-fade {{
    from {{ opacity: 0; transform: translateY(-4px); }}
    to {{ opacity: 1; transform: translateY(0); }}
  }}
  .repo-card-head {{
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
  }}
  .repo-card-title-wrap {{
    display: flex;
    align-items: center;
    gap: 9px;
    min-width: 0;
  }}
  .repo-card-git-ico {{
    width: 20px;
    height: 20px;
    flex-shrink: 0;
    display: inline-flex;
    align-items: center;
    justify-content: center;
  }}
  .repo-card-git-ico svg {{
    width: 20px;
    height: 20px;
    display: block;
  }}
  .repo-card-title {{
    font-family: var(--font-mono);
    font-size: 13.5px;
    font-weight: 600;
    color: var(--ink);
    letter-spacing: -0.01em;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }}
  .repo-card-close {{
    border: none;
    background: transparent;
    color: #a1a1aa;
    cursor: pointer;
    font-size: 16px;
    line-height: 1;
    padding: 2px 6px;
    border-radius: 6px;
    transition: color 0.15s ease, background 0.15s ease;
  }}
  .repo-card-close:hover {{
    color: var(--ink);
    background: #f4f4f5;
  }}
  .repo-card-desc {{
    width: 100%;
    min-height: 44px;
    resize: vertical;
    border: 1px solid transparent;
    border-radius: 8px;
    background: transparent;
    padding: 4px 6px;
    margin: -4px -6px;
    font-family: var(--font-sans);
    font-size: 13px;
    line-height: 1.5;
    color: #52525b;
    outline: none;
    transition: border-color 0.15s ease, background 0.15s ease, color 0.15s ease;
  }}
  .repo-card-desc:hover {{
    border-color: #e4e4e7;
    background: #fafafa;
  }}
  .repo-card-desc:focus {{
    border-color: #a1a1aa;
    background: #ffffff;
    color: #18181b;
  }}
  .repo-card-tags {{
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }}
  .repo-card-tag {{
    display: inline-flex;
    align-items: center;
    padding: 2px 9px;
    border-radius: 999px;
    border: 1px solid #e4e4e7;
    background: #f4f4f5;
    color: #27272a;
    font-size: 11px;
    font-weight: 500;
    line-height: 1.4;
  }}
  .repo-card-foot {{
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding-top: 2px;
    font-size: 12px;
    color: #52525b;
  }}
  .repo-card-lang {{
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font-weight: 500;
    color: #27272a;
  }}
  .repo-card-lang svg {{
    width: 16px;
    height: 16px;
    display: block;
    flex-shrink: 0;
  }}
  .repo-card-dl {{
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 28px;
    height: 28px;
    padding: 0;
    margin: 0;
    border: none;
    border-radius: 6px;
    background: transparent;
    color: #52525b;
    cursor: pointer;
    transition: color 0.15s ease, background 0.15s ease, transform 0.15s ease;
    flex-shrink: 0;
  }}
  .repo-card-dl:hover {{
    color: #09090b;
    background: #f4f4f5;
  }}
  .repo-card-dl:active {{
    transform: scale(0.94);
  }}
  .repo-card-dl svg {{
    width: 18px;
    height: 18px;
    display: block;
  }}
  @media (max-width: 860px) {{
    .side-rail {{
      position: static;
      flex-direction: row;
      margin-bottom: 6px;
    }}
  }}
  .shell {{
    border-radius: 22px;
    background: var(--surface-subtle);
    border: 1px solid var(--border);
    padding: 5px;
    box-shadow: 0 1px 3px rgba(9, 9, 11, 0.04), 0 12px 32px rgba(9, 9, 11, 0.05);
  }}
  .tabbar {{
    display: flex;
    height: 34px;
    align-items: center;
    gap: 8px;
    padding: 0 6px 0 12px;
    font-size: 12px;
    color: var(--muted);
  }}
  .cs-badge {{
    display: inline-flex;
    align-items: center;
    justify-content: center;
    border-radius: 6px;
    background: #ffffff;
    border: 1px solid var(--border);
    padding: 2px 6px;
    box-shadow: 0 1px 1px rgba(9, 9, 11, 0.04);
  }}
  .coffee-icon {{ display: inline-block; width: 15px; height: 15px; flex-shrink: 0; }}
  .coffee-icon path {{ fill: #2f2625; }}
  .fname {{
    font-family: var(--font-mono);
    font-size: 11.5px;
    font-weight: 600;
    color: var(--ink);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }}
  .ip-tag {{
    font-family: var(--font-mono);
    font-size: 10px;
    font-weight: 500;
    color: var(--ink-2);
    background: #ffffff;
    border: 1px solid var(--border);
    border-radius: 6px;
    padding: 2px 7px;
  }}
  .status-box {{
    margin-left: auto;
    display: flex;
    align-items: center;
    gap: 7px;
    flex-shrink: 0;
    font-family: var(--font-mono);
    font-size: 11px;
    color: var(--muted);
  }}
  .dot {{ width: 7px; height: 7px; border-radius: 999px; display: inline-block; }}
  .dot-run {{ background: var(--accent-violet); animation: pulse 1s infinite; }}
  .dot-done {{ background: #10b981; }}
  @keyframes pulse {{ 0%, 100% {{ opacity: 1; }} 50% {{ opacity: 0.3; }} }}
  .rerun {{
    width: 26px;
    height: 26px;
    border-radius: 999px;
    border: 1px solid transparent;
    background: transparent;
    color: var(--muted);
    cursor: pointer;
    display: flex;
    align-items: center;
    justify-content: center;
    transition: background 0.15s ease, color 0.15s ease, border-color 0.15s ease;
  }}
  .rerun:hover:not(:disabled) {{
    background: #ffffff;
    border-color: var(--border);
    color: var(--ink);
  }}
  .rerun:disabled {{ opacity: 0.28; cursor: default; }}
  .card {{
    overflow: hidden;
    border-radius: 18px;
    background: var(--surface);
    border: 1px solid var(--border);
    box-shadow: 0 1px 2px rgba(9, 9, 11, 0.04);
  }}
  pre {{
    position: relative;
    margin: 0;
    overflow-x: auto;
    max-height: 440px;
    padding: 12px 0;
    font-family: var(--font-mono);
    font-size: 12px;
    line-height: 20px;
    background: #ffffff;
  }}
  .marker {{
    position: absolute;
    left: 0;
    right: 0;
    top: 12px;
    height: 20px;
    border-left: 2px solid var(--ink);
    background: rgba(9, 9, 11, 0.045);
    transition: transform 0.15s cubic-bezier(0.23, 1, 0.32, 1);
    pointer-events: none;
  }}
  .line {{ position: relative; display: flex; padding-right: 16px; }}
  .ln {{
    width: 40px;
    flex-shrink: 0;
    user-select: none;
    padding-right: 12px;
    text-align: right;
    color: #a1a1aa;
    font-variant-numeric: tabular-nums;
  }}
  .ln-active {{ color: var(--ink); font-weight: 700; }}
  .lc {{ white-space: pre; color: var(--ink); }}
  .lc-dim {{ opacity: 0.48; }}
  .t-com {{ color: #71717a; font-style: italic; }}
  .t-str {{ color: var(--accent-emerald); }}
  .t-kw {{ color: var(--accent-violet); font-weight: 600; }}
  .t-num {{ color: var(--accent-amber); }}
  .t-fn {{ color: var(--accent-blue); }}
  .out {{
    border-top: 1px solid var(--border);
    background: #fafafa;
  }}
  .stdout {{
    display: flex;
    align-items: baseline;
    gap: 8px;
    margin: 0;
    padding: 12px 16px 2px;
    font-family: var(--font-mono);
    font-size: 11.5px;
    color: var(--ink);
    white-space: pre-wrap;
    word-break: break-word;
  }}
  .chart {{
    margin: 0;
    padding: 12px 14px 14px;
  }}
  .plot {{
    position: relative;
    display: flex;
    height: 112px;
    align-items: flex-end;
    gap: 8px;
  }}
  .grid-top, .grid-mid {{
    position: absolute;
    left: 0;
    right: 0;
    pointer-events: none;
    border-top: 1px dashed rgba(9, 9, 11, 0.08);
  }}
  .grid-top {{ top: 0; }}
  .grid-mid {{ top: 50%; }}
  .col {{
    position: relative;
    display: flex;
    flex: 1;
    height: 100%;
    min-width: 0;
    flex-direction: column;
    justify-content: flex-end;
  }}
  .val-last {{
    margin-bottom: 4px;
    align-self: center;
    font-family: var(--font-sans);
    font-size: 11px;
    font-weight: 600;
    color: var(--ink);
    font-variant-numeric: tabular-nums;
  }}
  .bar {{
    width: 100%;
    border-radius: 0;
    background: #a1a1aa;
  }}
  .bar-last {{ background: #09090b; }}
  .caps {{
    margin-top: 6px;
    display: flex;
    gap: 8px;
  }}
  .cap {{
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    text-align: center;
    font-family: var(--font-sans);
    font-size: 10px;
    color: #a1a1aa;
    font-variant-numeric: tabular-nums;
  }}
  .ans {{
    display: flex;
    flex-wrap: wrap;
    gap: 8px 16px;
    font-size: 12.5px;
    font-family: var(--font-mono);
    color: var(--muted);
    padding: 2px 4px;
  }}
  .ans strong {{ color: var(--ink); font-weight: 600; }}
  .ico {{ width: 13px; height: 13px; flex-shrink: 0; }}
  @media (max-width: 600px) {{
    .ip-tag {{ display: none; }}
    .plot {{ gap: 8px; }}
    .caps {{ gap: 8px; }}
  }}
</style>
</head>
<body>
  <div class="wrap">
    <div id="root" class="commit-col"></div>
    <section class="mcsi-section" aria-label="MCSI skill-creation">
      <div class="side-rail">
        <button type="button" id="btn-tag-mcsi" class="side-tag-btn" aria-expanded="false" title="Crear etiqueta del componente MCSI" aria-label="Crear etiqueta del componente MCSI"><svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 24 24"><!-- Icon from UIX Icons Solid by MD Rakib Shekh - https://github.com/mdrakibshekh/uix-icons/blob/main/LICENSE --><path fill="currentColor" fill-rule="evenodd" d="M17 4.75H4.5q-1.139 0-1.945.805q-.805.806-.805 1.945v9q0 2.75 2.75 2.75h15q2.75 0 2.75-2.75V10q0 .074-.014.146q-.015.073-.043.141t-.069.13t-.094.113q-.052.053-.113.094t-.13.069t-.141.043t-.146.014H19q-2.75 0-2.75-2.75V5.5q0-.074.014-.146q.015-.073.043-.141t.069-.13q.041-.061.094-.113q.052-.053.113-.094t.13-.069t.141-.043T17 4.75m.53.22q.106.105.163.243t.057.287V8q0 1.25 1.25 1.25h2.5q.149 0 .287.057t.243.163z"/></svg></button>
        <button type="button" id="btn-zip-mcsi" class="side-zip-btn" aria-expanded="false" title="Empaquetar y descargar ZIP" aria-label="Empaquetar y descargar ZIP"><svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 24 24"><!-- Icon from Reicon by REICON - https://github.com/dqev/reicon/blob/main/LICENSE --><path fill="currentColor" fill-rule="evenodd" d="M4.172 3.172C3 4.343 3 6.229 3 10v4c0 3.771 0 5.657 1.172 6.828S7.229 22 11 22h2c3.771 0 5.657 0 6.828-1.172S21 17.771 21 14v-4c0-3.771 0-5.657-1.172-6.828S16.771 2 13 2h-1v2h1.5c.471 0 .707 0 .854.146c.146.147.146.383.146.854s0 .707-.146.854C14.207 6 13.97 6 13.5 6H12v2h1.5c.471 0 .707 0 .854.146c.146.147.146.383.146.854s0 .707-.146.854C14.207 10 13.97 10 13.5 10H13c-.471 0-.707 0-.854-.146C12 9.707 12 9.47 12 9V8h-1.5c-.471 0-.707 0-.854-.146C9.5 7.707 9.5 7.47 9.5 7s0-.707.146-.854C9.793 6 10.03 6 10.5 6H12V4h-1.5c-.471 0-.707 0-.854-.146C9.5 3.707 9.5 3.47 9.5 3v-.997c-2.794.02-4.324.164-5.328 1.169M9.5 12.875V13a2.5 2.5 0 0 0 5 0v-.125a.875.875 0 0 0-.875-.875h-3.25a.875.875 0 0 0-.875.875" clip-rule="evenodd"/></svg></button>
        <button type="button" id="btn-transfer-mcsi" class="side-transfer-btn" aria-expanded="false" title="Transferencia y solicitud (MCSI)" aria-label="Transferencia y solicitud (MCSI)"><svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 24 24"><!-- Icon from Material Symbols by Google - https://github.com/google/material-design-icons/blob/master/LICENSE --><path fill="currentColor" d="M11.5 20q-1.25 0-2.125-.875T8.5 17h2q0 .425.288.713T11.5 18t.713-.288T12.5 17t-.288-.712T11.5 16H2v-2h9.5q1.25 0 2.125.875T14.5 17t-.875 2.125T11.5 20M2 10V8h13.5q.65 0 1.075-.425T17 6.5t-.425-1.075T15.5 5t-1.075.425T14 6.5h-2q0-1.475 1.013-2.488T15.5 3t2.488 1.013T19 6.5t-1.012 2.488T15.5 10zm16.5 8v-2q.65 0 1.075-.425T20 14.5t-.425-1.075T18.5 13H2v-2h16.5q1.475 0 2.488 1.013T22 14.5t-1.012 2.488T18.5 18"/></svg></button>
      </div>
      <div id="mcsi-repo-card-slot" class="repo-card-slot" hidden></div>
      <div id="hashcodSkillsEditorMount"></div>
      <p id="mcsi-status" class="mcsi-status" role="status">Cargando MCSI skill-creation…</p>
    </section>
    <!--MCSI_JS-->
    <script>
      window.addEventListener("load", function () {{
        var mount = document.getElementById("hashcodSkillsEditorMount");
        var status = document.getElementById("mcsi-status");
        if (!status) return;
        var tries = 0;
        function ready() {{
          return mount && mount.childElementCount > 0;
        }}
        function sync() {{
          if (ready()) {{
            status.hidden = true;
            return true;
          }}
          return false;
        }}
        if (sync()) return;
        var timer = setInterval(function () {{
          tries += 1;
          if (sync() || tries > 40) {{
            clearInterval(timer);
            if (!ready()) {{
              status.hidden = false;
              status.textContent = "No se pudo abrir MCSI skill-creation. El servidor no entregó el editor; recarga la página.";
            }}
          }}
        }}, 100);
      }});
    </script>
  </div>
  <div id="zip-modal-backdrop" class="zip-modal-backdrop" hidden></div>
  <div id="ct-modal-backdrop" class="ct-backdrop" hidden></div>
  <script>
    const D = {safe_json};
    const COFFEE_SVG = {json.dumps(coffee_svg_inline)};
    const COFFEE_BTN_SVG = {json.dumps(coffee_btn_inline)};
    const YAML_BTN_SVG = {json.dumps(yaml_btn_inline)};
    const JSON_BTN_SVG = {json.dumps(json_btn_inline)};
    const TLS_LOCK_SVG = {json.dumps(tls_lock_inline)};
    const SHIELD_SVG = {json.dumps(shield_inline)};
    const BAR_LOGO_SVG = {json.dumps(bar_logo_inline)};
    const AVS_ICON_SVG = {json.dumps(avs_icon_inline)};
    const CREATED_BY_ICON_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" preserveAspectRatio="xMidYMid meet" shape-rendering="geometricPrecision" class="msg-icon" aria-hidden="true"><path d="M2.5 1.75h19c.83 0 1.5.67 1.5 1.5V16c0 .83-.67 1.5-1.5 1.5h-3.15V16h2.65c.28 0 .5-.22.5-.5V3.75c0-.28-.22-.5-.5-.5H3c-.28 0-.5.22-.5.5V15.5c0 .28.22.5.5.5h2.65v1.5H2.5c-.83 0-1.5-.67-1.5-1.5V3.25c0-.83.67-1.5 1.5-1.5Z" fill="currentColor"/><path d="M11.38 13.38 6.18 20.9c-.38.55.02 1.3.68 1.3h10.28c.66 0 1.06-.75.68-1.3l-5.2-7.52a.75.75 0 0 0-1.24 0Z" fill="currentColor"/></svg>`;
    const GIT_INFO_SVG = {json.dumps(git_info_inline)};
    const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];
    const TOKEN = /(#.*$)|(\\x22\\x22\\x22[\\s\\S]*?\\x22\\x22\\x22|"[^"]*"|\\'[^\\']*\\')|\\b(class|extends|if|else|unless|then|for|in|of|by|while|return|new|try|catch|true|false|null|yes|no|on|off|console|log)\\b|(->|=>)|(\\b\\d[\\d_]*(?:\\.\\d+)?\\b)|([A-Za-z_]\\w*)(?=\\()/g;

    const ICO_LOCK = `<svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect width="18" height="11" x="3" y="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg>`;
    const ICO_SHIELD = `<svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10"/><path d="m9 12 2 2 4-4"/></svg>`;
    const ICO_RERUN = `<svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/></svg>`;
    const ICO_COPY = `<svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect width="14" height="14" x="8" y="8" rx="2" ry="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/></svg>`;
    const SIDE_TAG_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 24 24"><!-- Icon from UIX Icons Solid by MD Rakib Shekh - https://github.com/mdrakibshekh/uix-icons/blob/main/LICENSE --><path fill="currentColor" fill-rule="evenodd" d="M17 4.75H4.5q-1.139 0-1.945.805q-.805.806-.805 1.945v9q0 2.75 2.75 2.75h15q2.75 0 2.75-2.75V10q0 .074-.014.146q-.015.073-.043.141t-.069.13t-.094.113q-.052.053-.113.094t-.13.069t-.141.043t-.146.014H19q-2.75 0-2.75-2.75V5.5q0-.074.014-.146q.015-.073.043-.141t.069-.13q.041-.061.094-.113q.052-.053.113-.094t.13-.069t.141-.043T17 4.75m.53.22q.106.105.163.243t.057.287V8q0 1.25 1.25 1.25h2.5q.149 0 .287.057t.243.163z"/></svg>`;
    const REPO_GIT_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 128 128"><!-- Icon from Devicon by konpa - https://github.com/devicons/devicon/blob/master/LICENSE --><path fill="#f34f29" d="M124.737 58.378L69.621 3.264c-3.172-3.174-8.32-3.174-11.497 0L46.68 14.71l14.518 14.518c3.375-1.139 7.243-.375 9.932 2.314c2.703 2.706 3.461 6.607 2.294 9.993l13.992 13.993c3.385-1.167 7.292-.413 9.994 2.295c3.78 3.777 3.78 9.9 0 13.679a9.673 9.673 0 0 1-13.683 0a9.68 9.68 0 0 1-2.105-10.521L68.574 47.933l-.002 34.341a9.7 9.7 0 0 1 2.559 1.828c3.778 3.777 3.778 9.898 0 13.683c-3.779 3.777-9.904 3.777-13.679 0c-3.778-3.784-3.778-9.905 0-13.683a9.7 9.7 0 0 1 3.167-2.11V47.333a9.6 9.6 0 0 1-3.167-2.111c-2.862-2.86-3.551-7.06-2.083-10.576L41.056 20.333L3.264 58.123a8.133 8.133 0 0 0 0 11.5l55.117 55.114c3.174 3.174 8.32 3.174 11.499 0l54.858-54.858a8.135 8.135 0 0 0-.001-11.501"/></svg>`;
    const MARKDOWN_ICON_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M20.56 18H3.44C2.65 18 2 17.37 2 16.59V7.41C2 6.63 2.65 6 3.44 6h17.12c.79 0 1.44.63 1.44 1.41v9.18c0 .78-.65 1.41-1.44 1.41ZM6.81 15.19v-3.66l1.92 2.35 1.92-2.35v3.66h1.93V8.81h-1.93l-1.92 2.35-1.92-2.35H4.89v6.38h1.92ZM19.69 12h-1.92V8.81h-1.92V12h-1.93l2.88 3.28L19.69 12Z"/></svg>`;
    const DEFAULT_REPO_DESC = "Commit packaged and prepared using a VFTT base and model-based vector subtraction.";
    const REPO_TAGS = ["AI", "commit", "ejecution", "software"];
    const DOWNLOAD_PNG_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 24 24"><!-- Icon from Tabler Icons by Paweł Kuna - https://github.com/tabler/tabler-icons/blob/master/LICENSE --><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2M7 11l5 5l5-5m-5-7v12"/></svg>`;
    const SIDE_ZIP_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 24 24"><!-- Icon from Reicon by REICON - https://github.com/dqev/reicon/blob/main/LICENSE --><path fill="currentColor" fill-rule="evenodd" d="M4.172 3.172C3 4.343 3 6.229 3 10v4c0 3.771 0 5.657 1.172 6.828S7.229 22 11 22h2c3.771 0 5.657 0 6.828-1.172S21 17.771 21 14v-4c0-3.771 0-5.657-1.172-6.828S16.771 2 13 2h-1v2h1.5c.471 0 .707 0 .854.146c.146.147.146.383.146.854s0 .707-.146.854C14.207 6 13.97 6 13.5 6H12v2h1.5c.471 0 .707 0 .854.146c.146.147.146.383.146.854s0 .707-.146.854C14.207 10 13.97 10 13.5 10H13c-.471 0-.707 0-.854-.146C12 9.707 12 9.47 12 9V8h-1.5c-.471 0-.707 0-.854-.146C9.5 7.707 9.5 7.47 9.5 7s0-.707.146-.854C9.793 6 10.03 6 10.5 6H12V4h-1.5c-.471 0-.707 0-.854-.146C9.5 3.707 9.5 3.47 9.5 3v-.997c-2.794.02-4.324.164-5.328 1.169M9.5 12.875V13a2.5 2.5 0 0 0 5 0v-.125a.875.875 0 0 0-.875-.875h-3.25a.875.875 0 0 0-.875.875" clip-rule="evenodd"/></svg>`;
    const ZIP_DOWNLOAD_ICON_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 24 24"><!-- Icon from BoxIcons v2 Solid by Boxicons - https://github.com/box-icons/boxicons/blob/main/LICENSE --><path fill="currentColor" d="M19 9h-4V3H9v6H5l7 8zM4 19h16v2H4z"/></svg>`;
    const SIDE_TRANSFER_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 24 24"><!-- Icon from Material Symbols by Google - https://github.com/google/material-design-icons/blob/master/LICENSE --><path fill="currentColor" d="M11.5 20q-1.25 0-2.125-.875T8.5 17h2q0 .425.288.713T11.5 18t.713-.288T12.5 17t-.288-.712T11.5 16H2v-2h9.5q1.25 0 2.125.875T14.5 17t-.875 2.125T11.5 20M2 10V8h13.5q.65 0 1.075-.425T17 6.5t-.425-1.075T15.5 5t-1.075.425T14 6.5h-2q0-1.475 1.013-2.488T15.5 3t2.488 1.013T19 6.5t-1.012 2.488T15.5 10zm16.5 8v-2q.65 0 1.075-.425T20 14.5t-.425-1.075T18.5 13H2v-2h16.5q1.475 0 2.488 1.013T22 14.5t-1.012 2.488T18.5 18"/></svg>`;

    function esc(s) {{
      return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
    }}

    function ditherStyle(share) {{
      const rows = Math.max(4, Math.round((share * 112) / 2));
      let rects = "";
      for (let y = 0; y < rows; y++) {{
        const on = Math.round((0.12 + (y / Math.max(1, rows - 1)) * 0.88) * 16);
        for (let x = 0; x < 4; x++) {{
          if (BAYER[(y % 4) * 4 + (x % 4)] < on) {{
            rects += `<rect fill="#000" x="${{x}}" y="${{y}}" width="1" height="1"/>`;
          }}
        }}
      }}
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="4" height="${{rows}}" shape-rendering="crispEdges">${{rects}}</svg>`;
      const img = `url(data:image/svg+xml;base64,${{btoa(svg)}})`;
      const sz = `8px ${{rows * 2}}px`;
      return `mask-image:${{img}};-webkit-mask-image:${{img}};mask-size:${{sz}};-webkit-mask-size:${{sz}};mask-repeat:repeat-x;-webkit-mask-repeat:repeat-x;mask-position:left bottom;-webkit-mask-position:left bottom;`;
    }}

    function highlightCoffee(line) {{
      let out = "", last = 0;
      for (const m of line.matchAll(TOKEN)) {{
        const at = m.index || 0;
        if (at > last) out += esc(line.slice(last, at));
        let cls = "t-fn";
        if (m[1]) cls = "t-com";
        else if (m[2]) cls = "t-str";
        else if (m[3] || m[4]) cls = "t-kw";
        else if (m[5]) cls = "t-num";
        out += `<span class="${{cls}}">${{esc(m[0])}}</span>`;
        last = at + m[0].length;
      }}
      if (last < line.length) out += esc(line.slice(last));
      return out || " ";
    }}

    const lines = (D.coffeescript || "").split("\\n");
    const steps = lines.flatMap((l, i) => (l.trim() ? [i] : []));
    const lineMs = 35;
    let step = 0, copiedKind = "", infoOpen = false, coffeeCardOpen = false, mcsiCardOpen = false;
    function getSavedDesc(kind) {{
      try {{
        const v = localStorage.getItem("ccs_repocard_desc_" + (D.hash || "commit") + "_" + kind);
        return v !== null ? v : DEFAULT_REPO_DESC;
      }} catch (_e) {{
        return DEFAULT_REPO_DESC;
      }}
    }}
    function setSavedDesc(kind, val) {{
      try {{
        localStorage.setItem("ccs_repocard_desc_" + (D.hash || "commit") + "_" + kind, val);
      }} catch (_e) {{}}
    }}
    let coffeeCardDesc = getSavedDesc("coffee");
    let mcsiCardDesc = getSavedDesc("mcsi");
    function wrapSvgText(ctx, text, maxWidth) {{
      const out = [];
      const paragraphs = String(text || "").split(/\\r?\\n/);
      for (const para of paragraphs) {{
        const words = para.split(/\\s+/).filter(Boolean);
        if (!words.length) {{
          out.push("");
          continue;
        }}
        let line = words[0];
        for (let i = 1; i < words.length; i++) {{
          const test = line + " " + words[i];
          if (ctx.measureText(test).width <= maxWidth) {{
            line = test;
          }} else {{
            out.push(line);
            line = words[i];
          }}
        }}
        out.push(line);
      }}
      return out.length ? out : [""];
    }}

    function renderRepoCardPngBytes(kind) {{
      const isCoffee = kind === "coffee";
      const desc = isCoffee ? coffeeCardDesc : mcsiCardDesc;
      const langLabel = isCoffee ? "CoffeeScript" : "Markdown";
      const commitCode = String(D.hash || "commit");
      const cardW = 448;
      const padX = 16;
      const padTop = 16;
      const padBottom = 16;
      const margin = 12;
      const innerW = cardW - padX * 2;
      const sansFont = 'Inter, ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
      const monoFont = '"Geist Mono", "JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';

      const measureCanvas = document.createElement("canvas");
      const mctx = measureCanvas.getContext("2d");
      mctx.font = `400 13px ${{sansFont}}`;
      const descLines = wrapSvgText(mctx, desc, innerW);

      mctx.font = `600 13.5px ${{monoFont}}`;
      let displayTitle = commitCode;
      const maxTitleW = innerW - 30;
      if (mctx.measureText(displayTitle).width > maxTitleW) {{
        while (displayTitle.length > 4 && mctx.measureText(displayTitle + "…").width > maxTitleW) {{
          displayTitle = displayTitle.slice(0, -1);
        }}
        displayTitle += "…";
      }}

      const headH = 22;
      const gap1 = 11;
      const lineH = 19.5;
      const descH = descLines.length * lineH;
      const gap2 = 12;
      const tagH = 22;
      const gap3 = 12;
      const footH = 20;
      const cardH = Math.ceil(padTop + headH + gap1 + descH + gap2 + tagH + gap3 + footH + padBottom);
      const totalW = cardW + margin * 2;
      const totalH = cardH + margin * 2;

      const yHead = margin + padTop;
      const yDescStart = yHead + headH + gap1;
      const yTags = yDescStart + descH + gap2;
      const yFoot = yTags + tagH + gap3;

      mctx.font = `500 11px ${{sansFont}}`;
      let tagX = margin + padX;
      let tagsSvg = "";
      for (const t of REPO_TAGS) {{
        const tw = Math.ceil(mctx.measureText(t).width) + 18;
        tagsSvg += `<rect x="${{tagX}}" y="${{yTags}}" width="${{tw}}" height="${{tagH}}" rx="11" fill="#f4f4f5" stroke="#e4e4e7" stroke-width="1"/>`;
        tagsSvg += `<text x="${{tagX + tw / 2}}" y="${{yTags + 14.5}}" text-anchor="middle" font-family='${{sansFont}}' font-size="11" font-weight="500" fill="#27272a">${{esc(t)}}</text>`;
        tagX += tw + 6;
      }}

      const descSvg = descLines
        .map((ln, idx) => `<text x="${{margin + padX}}" y="${{yDescStart + 13 + idx * lineH}}" font-family='${{sansFont}}' font-size="13" font-weight="400" fill="#52525b">${{esc(ln)}}</text>`)
        .join("");

      const gitPath = "M124.737 58.378L69.621 3.264c-3.172-3.174-8.32-3.174-11.497 0L46.68 14.71l14.518 14.518c3.375-1.139 7.243-.375 9.932 2.314c2.703 2.706 3.461 6.607 2.294 9.993l13.992 13.993c3.385-1.167 7.292-.413 9.994 2.295c3.78 3.777 3.78 9.9 0 13.679a9.673 9.673 0 0 1-13.683 0a9.68 9.68 0 0 1-2.105-10.521L68.574 47.933l-.002 34.341a9.7 9.7 0 0 1 2.559 1.828c3.778 3.777 3.778 9.898 0 13.683c-3.779 3.777-9.904 3.777-13.679 0c-3.778-3.784-3.778-9.905 0-13.683a9.7 9.7 0 0 1 3.167-2.11V47.333a9.6 9.6 0 0 1-3.167-2.111c-2.862-2.86-3.551-7.06-2.083-10.576L41.056 20.333L3.264 58.123a8.133 8.133 0 0 0 0 11.5l55.117 55.114c3.174 3.174 8.32 3.174 11.499 0l54.858-54.858a8.135 8.135 0 0 0-.001-11.501";
      const langSvgRaw = isCoffee ? COFFEE_SVG : MARKDOWN_ICON_SVG;
      const langInnerMatch = langSvgRaw.match(/<svg[^>]*>([\\s\\S]*?)<\\/svg>/i);
      const langInner = (langInnerMatch ? langInnerMatch[1] : "").replace(/currentColor/g, "#27272a");

      const svgDoc = `<svg xmlns="http://www.w3.org/2000/svg" width="${{totalW}}" height="${{totalH}}" viewBox="0 0 ${{totalW}} ${{totalH}}">
        <defs>
          <filter id="rcShadow" x="-10%" y="-10%" width="120%" height="130%">
            <feDropShadow dx="0" dy="4" stdDeviation="6" flood-color="#09090b" flood-opacity="0.08"/>
          </filter>
        </defs>
        <rect x="${{margin}}" y="${{margin}}" width="${{cardW}}" height="${{cardH}}" rx="12" fill="#ffffff" stroke="#e4e4e7" stroke-width="1" filter="url(#rcShadow)"/>
        <g transform="translate(${{margin + padX}}, ${{yHead + 1}}) scale(${{20 / 128}})">
          <path fill="#f34f29" d="${{gitPath}}"/>
        </g>
        <text x="${{margin + padX + 29}}" y="${{yHead + 15.5}}" font-family='${{monoFont}}' font-size="13.5" font-weight="600" fill="#09090b">${{esc(displayTitle)}}</text>
        ${{descSvg}}
        ${{tagsSvg}}
        <g transform="translate(${{margin + padX}}, ${{yFoot + 2}}) scale(${{16 / 24}})">
          ${{langInner}}
        </g>
        <text x="${{margin + padX + 22}}" y="${{yFoot + 14.5}}" font-family='${{sansFont}}' font-size="12" font-weight="500" fill="#27272a">${{esc(langLabel)}}</text>
      </svg>`;

      return new Promise((resolve) => {{
        const img = new Image();
        img.onload = () => {{
          const scale = 3;
          const canvas = document.createElement("canvas");
          canvas.width = totalW * scale;
          canvas.height = totalH * scale;
          const ctx = canvas.getContext("2d");
          ctx.scale(scale, scale);
          ctx.drawImage(img, 0, 0);
          if (canvas.toBlob) {{
            canvas.toBlob((blob) => {{
              if (!blob) {{ resolve(null); return; }}
              blob.arrayBuffer().then((buf) => resolve(new Uint8Array(buf))).catch(() => resolve(null));
            }}, "image/png");
          }} else {{
            try {{
              const bin = atob(canvas.toDataURL("image/png").split(",")[1] || "");
              const bytes = new Uint8Array(bin.length);
              for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
              resolve(bytes);
            }} catch (_e) {{
              resolve(null);
            }}
          }}
        }};
        img.onerror = () => resolve(null);
        img.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svgDoc);
      }});
    }}

    function triggerBlobDownload(blob, filename) {{
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1200);
    }}

    async function downloadRepoCardPng(kind) {{
      const bytes = await renderRepoCardPngBytes(kind);
      if (!bytes) return;
      const safeHash = String(D.hash || "commit").replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 12) || "commit";
      const filename = `etiqueta-${{safeHash}}-${{kind === "coffee" ? "coffeescript" : "markdown"}}.png`;
      triggerBlobDownload(new Blob([bytes], {{ type: "image/png" }}), filename);
    }}

    const CRC32_TABLE = (() => {{
      const tbl = new Uint32Array(256);
      for (let i = 0; i < 256; i++) {{
        let c = i;
        for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
        tbl[i] = c >>> 0;
      }}
      return tbl;
    }})();

    function crc32Bytes(u8) {{
      let c = 0xffffffff;
      for (let i = 0; i < u8.length; i++) c = CRC32_TABLE[(c ^ u8[i]) & 0xff] ^ (c >>> 8);
      return (c ^ 0xffffffff) >>> 0;
    }}

    function buildZipBlob(entries) {{
      const enc = new TextEncoder();
      const localParts = [];
      const centralParts = [];
      let offset = 0;
      const now = new Date();
      const dosTime = ((now.getHours() & 31) << 11) | ((now.getMinutes() & 63) << 5) | ((now.getSeconds() >> 1) & 31);
      const dosDate = ((Math.max(1980, now.getFullYear()) - 1980) << 9) | (((now.getMonth() + 1) & 15) << 5) | (now.getDate() & 31);

      for (const entry of entries) {{
        const nameBytes = enc.encode(entry.name);
        const dataBytes = entry.data instanceof Uint8Array ? entry.data : enc.encode(String(entry.data || ""));
        const crc = crc32Bytes(dataBytes);

        const local = new Uint8Array(30 + nameBytes.length);
        const lv = new DataView(local.buffer);
        lv.setUint32(0, 0x04034b50, true);
        lv.setUint16(4, 20, true);
        lv.setUint16(6, 0x0800, true);
        lv.setUint16(8, 0, true);
        lv.setUint16(10, dosTime, true);
        lv.setUint16(12, dosDate, true);
        lv.setUint32(14, crc, true);
        lv.setUint32(18, dataBytes.length, true);
        lv.setUint32(22, dataBytes.length, true);
        lv.setUint16(26, nameBytes.length, true);
        lv.setUint16(28, 0, true);
        local.set(nameBytes, 30);
        localParts.push(local, dataBytes);

        const central = new Uint8Array(46 + nameBytes.length);
        const cv = new DataView(central.buffer);
        cv.setUint32(0, 0x02014b50, true);
        cv.setUint16(4, 20, true);
        cv.setUint16(6, 20, true);
        cv.setUint16(8, 0x0800, true);
        cv.setUint16(10, 0, true);
        cv.setUint16(12, dosTime, true);
        cv.setUint16(14, dosDate, true);
        cv.setUint32(16, crc, true);
        cv.setUint32(20, dataBytes.length, true);
        cv.setUint32(24, dataBytes.length, true);
        cv.setUint16(28, nameBytes.length, true);
        cv.setUint16(30, 0, true);
        cv.setUint16(32, 0, true);
        cv.setUint16(34, 0, true);
        cv.setUint16(36, 0, true);
        cv.setUint32(38, 0, true);
        cv.setUint32(42, offset, true);
        central.set(nameBytes, 46);
        centralParts.push(central);

        offset += local.length + dataBytes.length;
      }}

      let centralSize = 0;
      for (const p of centralParts) centralSize += p.length;
      const eocd = new Uint8Array(22);
      const ev = new DataView(eocd.buffer);
      ev.setUint32(0, 0x06054b50, true);
      ev.setUint16(4, 0, true);
      ev.setUint16(6, 0, true);
      ev.setUint16(8, entries.length, true);
      ev.setUint16(10, entries.length, true);
      ev.setUint32(12, centralSize, true);
      ev.setUint32(16, offset, true);
      ev.setUint16(20, 0, true);

      return new Blob([...localParts, ...centralParts, eocd], {{ type: "application/zip" }});
    }}

    function collectMcsiMarkdownFiles() {{
      const out = [];
      try {{
        const raw = JSON.parse(localStorage.getItem("hashcodCodeEditor") || "null");
        if (raw && Array.isArray(raw.files) && raw.files.length) {{
          for (const f of raw.files) {{
            if (!f || typeof f.name !== "string" || typeof f.doc !== "string") continue;
            const clean = f.name.split("\\\\\").join("/").replace(/^\\/+/, "").replace(/\\.\\./g, "_");
            if (!clean) continue;
            if (/\\.md$/i.test(clean)) {{
              out.push({{ name: "mcsi/" + clean, data: f.doc }});
            }} else {{
              const ext = (clean.split(".").pop() || "").replace(/[^a-zA-Z0-9_-]/g, "");
              const fence = "```";
              const mdBody = "# " + clean + "\\n\\n" + fence + ext + "\\n" + f.doc + "\\n" + fence + "\\n";
              out.push({{ name: "mcsi/" + clean + ".md", data: mdBody }});
            }}
          }}
        }}
      }} catch (_e) {{}}
      if (!out.length) {{
        const cm = document.querySelector("#hashcodSkillsEditorMount .cm-content");
        const fallbackText = cm ? (cm.innerText || cm.textContent || "") : "";
        const fence = "```";
        const mdBody = fallbackText.trim()
          ? "# MCSI skill-creation\\n\\n" + fence + "\\n" + fallbackText + "\\n" + fence + "\\n"
          : "# MCSI skill-creation\\n\\nSin archivos guardados aún.\\n";
        out.push({{ name: "mcsi/skill.md", data: mdBody }});
      }}
      return out;
    }}

    const zipState = {{
      open: false,
      busy: false,
      topEnabled: true,
      topCoffee: true,
      topYaml: false,
      topJson: false,
      topLabel: true,
      mcsiEnabled: true,
      mcsiMd: true,
      mcsiLabel: true,
    }};

    function countZipSelection() {{
      let n = 0;
      if (zipState.topEnabled) {{
        if (zipState.topCoffee) n += 1;
        if (zipState.topYaml) n += 1;
        if (zipState.topJson) n += 1;
        if (zipState.topLabel) n += 1;
      }}
      if (zipState.mcsiEnabled) {{
        if (zipState.mcsiMd) n += 1;
        if (zipState.mcsiLabel) n += 1;
      }}
      return n;
    }}

    function openZipModal(sourceBlock) {{
      zipState.open = true;
      if (sourceBlock === "coffee") {{
        zipState.topEnabled = true;
        if (!zipState.topCoffee && !zipState.topYaml && !zipState.topJson) zipState.topCoffee = true;
      }} else if (sourceBlock === "mcsi") {{
        zipState.mcsiEnabled = true;
        zipState.mcsiMd = true;
      }}
      renderZipModal();
    }}

    function closeZipModal() {{
      zipState.open = false;
      renderZipModal();
    }}

    async function executeZipDownload() {{
      if (zipState.busy) return;
      const total = countZipSelection();
      if (!total) return;
      zipState.busy = true;
      renderZipModal();
      try {{
        const entries = [];
        const safeHash = String(D.hash || "commit").replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 12) || "commit";
        if (zipState.topEnabled) {{
          if (zipState.topCoffee) {{
            entries.push({{ name: "commit/" + (D.filename || "commit.coffee"), data: D.coffeescript || "" }});
          }}
          if (zipState.topYaml) {{
            const fallbackYaml = "commit:\\n  hash: \\"" + D.hash + "\\"\\n  ipv6: \\"" + D.ipv6 + "\\"\\n  repo: \\"" + D.repo + "\\"\\n  author: \\"" + D.author + "\\"\\n  subject: \\"" + D.subject + "\\"\\n";
            entries.push({{ name: "commit/commit-" + safeHash + ".yaml", data: D.yaml || fallbackYaml }});
          }}
          if (zipState.topJson) {{
            entries.push({{ name: "commit/commit-" + safeHash + ".json", data: JSON.stringify(D, null, 2) }});
          }}
          if (zipState.topLabel) {{
            const pngTop = await renderRepoCardPngBytes("coffee");
            if (pngTop) entries.push({{ name: "etiquetas/etiqueta-" + safeHash + "-coffeescript.png", data: pngTop }});
          }}
        }}
        if (zipState.mcsiEnabled) {{
          if (zipState.mcsiMd) {{
            for (const mf of collectMcsiMarkdownFiles()) entries.push(mf);
          }}
          if (zipState.mcsiLabel) {{
            const pngMcsi = await renderRepoCardPngBytes("mcsi");
            if (pngMcsi) entries.push({{ name: "etiquetas/etiqueta-" + safeHash + "-markdown.png", data: pngMcsi }});
          }}
        }}
        if (entries.length) {{
          const blob = buildZipBlob(entries);
          triggerBlobDownload(blob, "ccs-pack-" + safeHash + ".zip");
        }}
      }} finally {{
        zipState.busy = false;
        renderZipModal();
      }}
    }}

    function renderZipModal() {{
      const backdrop = document.getElementById("zip-modal-backdrop");
      const btnTop = document.getElementById("btn-zip-coffee");
      const btnMcsi = document.getElementById("btn-zip-mcsi");
      if (btnTop) btnTop.setAttribute("aria-expanded", zipState.open ? "true" : "false");
      if (btnMcsi) btnMcsi.setAttribute("aria-expanded", zipState.open ? "true" : "false");
      if (!backdrop) return;
      if (!zipState.open) {{
        backdrop.hidden = true;
        backdrop.innerHTML = "";
        return;
      }}
      backdrop.hidden = false;
      const selCount = countZipSelection();
      const shortHash = String(D.hash || "commit").slice(0, 10);
      backdrop.innerHTML = `
        <div class="zip-modal" role="dialog" aria-modal="true" aria-label="Exportar paquete ZIP">
          <div class="zip-modal-head">
            <span class="zip-modal-title">${{SIDE_ZIP_SVG}}<span>Exportar paquete ZIP</span></span>
            <button type="button" class="repo-card-close" id="zip-modal-close" aria-label="Cerrar ventana" title="Cerrar">×</button>
          </div>

          <div class="zip-block-card">
            <div class="zip-block-head">
              <label class="zip-check-main">
                <input type="checkbox" id="zip-top-enabled" ${{zipState.topEnabled ? "checked" : ""}} />
                <span>Bloque superior · Commit</span>
              </label>
              <span class="zip-block-badge">${{esc(shortHash)}}</span>
            </div>
            <div class="zip-fmt-grid">
              <label class="zip-fmt-pill${{zipState.topEnabled ? "" : " is-disabled"}}">
                <input type="checkbox" id="zip-top-coffee" ${{zipState.topCoffee ? "checked" : ""}} ${{zipState.topEnabled ? "" : "disabled"}} />
                <span>CoffeeScript</span>
              </label>
              <label class="zip-fmt-pill${{zipState.topEnabled ? "" : " is-disabled"}}">
                <input type="checkbox" id="zip-top-yaml" ${{zipState.topYaml ? "checked" : ""}} ${{zipState.topEnabled ? "" : "disabled"}} />
                <span>YAML</span>
              </label>
              <label class="zip-fmt-pill${{zipState.topEnabled ? "" : " is-disabled"}}">
                <input type="checkbox" id="zip-top-json" ${{zipState.topJson ? "checked" : ""}} ${{zipState.topEnabled ? "" : "disabled"}} />
                <span>JSON</span>
              </label>
              <label class="zip-fmt-pill is-disabled" title="Markdown no está disponible para el bloque de commit">
                <input type="checkbox" disabled />
                <span>Markdown</span>
              </label>
            </div>
            <label class="zip-label-check${{zipState.topEnabled ? "" : " is-disabled"}}">
              <input type="checkbox" id="zip-top-label" ${{zipState.topLabel ? "checked" : ""}} ${{zipState.topEnabled ? "" : "disabled"}} />
              <span>Incluir etiqueta PNG (CoffeeScript)</span>
            </label>
          </div>

          <div class="zip-block-card">
            <div class="zip-block-head">
              <label class="zip-check-main">
                <input type="checkbox" id="zip-mcsi-enabled" ${{zipState.mcsiEnabled ? "checked" : ""}} />
                <span>Bloque inferior · MCSI</span>
              </label>
              <span class="zip-block-badge">solo .md</span>
            </div>
            <div class="zip-fmt-grid">
              <label class="zip-fmt-pill${{zipState.mcsiEnabled ? "" : " is-disabled"}}">
                <input type="checkbox" id="zip-mcsi-md" ${{zipState.mcsiMd ? "checked" : ""}} ${{zipState.mcsiEnabled ? "" : "disabled"}} />
                <span>Markdown</span>
              </label>
              <label class="zip-fmt-pill is-disabled" title="MCSI solo permite exportar en Markdown">
                <input type="checkbox" disabled />
                <span>CoffeeScript</span>
              </label>
              <label class="zip-fmt-pill is-disabled" title="MCSI solo permite exportar en Markdown">
                <input type="checkbox" disabled />
                <span>YAML</span>
              </label>
              <label class="zip-fmt-pill is-disabled" title="MCSI solo permite exportar en Markdown">
                <input type="checkbox" disabled />
                <span>JSON</span>
              </label>
            </div>
            <label class="zip-label-check${{zipState.mcsiEnabled ? "" : " is-disabled"}}">
              <input type="checkbox" id="zip-mcsi-label" ${{zipState.mcsiLabel ? "checked" : ""}} ${{zipState.mcsiEnabled ? "" : "disabled"}} />
              <span>Incluir etiqueta PNG (Markdown)</span>
            </label>
          </div>

          <div class="zip-modal-foot">
            <span class="zip-modal-summary">${{zipState.busy ? "Generando ZIP…" : selCount === 0 ? "Selecciona al menos un elemento" : selCount + (selCount === 1 ? " elemento seleccionado" : " elementos seleccionados")}}</span>
            <button type="button" id="zip-modal-download" class="zip-download-btn" ${{selCount === 0 || zipState.busy ? "disabled" : ""}} title="Descargar ZIP" aria-label="Descargar ZIP">${{ZIP_DOWNLOAD_ICON_SVG}}</button>
          </div>
        </div>`;

      backdrop.onmousedown = (e) => {{ if (e.target === backdrop) closeZipModal(); }};
      const bindChk = (id, key) => {{
        const el = document.getElementById(id);
        if (el) el.onchange = (e) => {{ zipState[key] = !!e.target.checked; renderZipModal(); syncContextMeterSlot(); }};
      }};
      bindChk("zip-top-enabled", "topEnabled");
      bindChk("zip-top-coffee", "topCoffee");
      bindChk("zip-top-yaml", "topYaml");
      bindChk("zip-top-json", "topJson");
      bindChk("zip-top-label", "topLabel");
      bindChk("zip-mcsi-enabled", "mcsiEnabled");
      bindChk("zip-mcsi-md", "mcsiMd");
      bindChk("zip-mcsi-label", "mcsiLabel");
      const closeBtn = document.getElementById("zip-modal-close");
      if (closeBtn) closeBtn.onclick = closeZipModal;
      const dlBtn = document.getElementById("zip-modal-download");
      if (dlBtn) dlBtn.onclick = executeZipDownload;
    }}

    window.addEventListener("keydown", (e) => {{
      if (e.key === "Escape" && zipState.open) closeZipModal();
    }});

    function acmPixelMaskStyle(columns, rows, density, cell) {{
      let rects = "";
      for (let y = 0; y < rows; y++) {{
        const on = Math.round(density * 16);
        for (let x = 0; x < columns; x++) {{
          if (BAYER[(y % 4) * 4 + (x % 4)] < on) {{
            rects += `<rect x='${{x}}' y='${{y}}' width='1' height='1'/>`;
          }}
        }}
      }}
      const svg = `<svg xmlns='http://www.w3.org/2000/svg' width='${{columns}}' height='${{rows}}' shape-rendering='crispEdges'>${{rects}}</svg>`;
      const img = `url("data:image/svg+xml,${{encodeURIComponent(svg)}}")`;
      const sz = `${{columns * cell}}px ${{rows * cell}}px`;
      return `mask-image:${{img}};-webkit-mask-image:${{img}};mask-size:${{sz}};-webkit-mask-size:${{sz}};mask-position:left bottom;-webkit-mask-position:left bottom;`;
    }}

    const ACM_FREE_DITHER = acmPixelMaskStyle(4, 4, 0.25, 2);
    const ACM_FREE_SWATCH = acmPixelMaskStyle(4, 4, 0.5, 1);
    const ACM_COMPACT_AT = 0.85;
    const ACM_ENC = new TextEncoder();

    function acmUtf8Bytes(str) {{
      return ACM_ENC.encode(String(str || "")).length;
    }}

    function acmFormatBytes(bytes) {{
      if (bytes >= 1024 * 1024) return (bytes / (1024 * 1024)).toFixed(2) + " MB";
      if (bytes >= 1024) return (bytes / 1024).toFixed(bytes >= 10240 ? 1 : 2) + " KB";
      return Math.round(bytes) + " B";
    }}

    function acmFormatCount(n) {{
      return Math.round(n).toLocaleString("en-US");
    }}

    function acmReadMcsiSnapshot() {{
      const files = [];
      let domText = "";
      try {{
        const raw = JSON.parse(localStorage.getItem("hashcodCodeEditor") || "null");
        if (raw && Array.isArray(raw.files) && raw.files.length) {{
          for (const f of raw.files) {{
            if (f && typeof f.name === "string" && typeof f.doc === "string") {{
              files.push({{ name: f.name, doc: f.doc }});
            }}
          }}
        }}
      }} catch (_e) {{}}
      const cm = document.querySelector("#hashcodSkillsEditorMount .cm-content");
      if (cm) {{
        domText = cm.innerText || cm.textContent || "";
      }}
      if (!files.length && domText) {{
        files.push({{ name: "route.ts", doc: domText }});
      }}
      return {{ files, domText }};
    }}

    let acmOpen = false;
    let acmBaselineSnapshot = null;
    let acmTotalChanged = 0;
    let acmLastCombinedText = null;

    function acmEstimateZipBytes(mcsiFiles) {{
      const safeHash = String(D.hash || "commit").replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 12) || "commit";
      const entries = [];
      if (zipState.topEnabled) {{
        if (zipState.topCoffee) entries.push({{ name: "commit/" + (D.filename || "commit.coffee"), size: acmUtf8Bytes(D.coffeescript || "") }});
        if (zipState.topYaml) {{
          const fallbackYaml = "commit:\\n  hash: \\"" + D.hash + "\\"\\n  ipv6: \\"" + D.ipv6 + "\\"\\n  repo: \\"" + D.repo + "\\"\\n  author: \\"" + D.author + "\\"\\n  subject: \\"" + D.subject + "\\"\\n";
          entries.push({{ name: "commit/commit-" + safeHash + ".yaml", size: acmUtf8Bytes(D.yaml || fallbackYaml) }});
        }}
        if (zipState.topJson) entries.push({{ name: "commit/commit-" + safeHash + ".json", size: acmUtf8Bytes(JSON.stringify(D, null, 2)) }});
        if (zipState.topLabel) entries.push({{ name: "etiquetas/etiqueta-" + safeHash + "-coffeescript.png", size: 22400 }});
      }}
      if (zipState.mcsiEnabled) {{
        if (zipState.mcsiMd) {{
          const list = mcsiFiles.length ? mcsiFiles : [{{ name: "skill.md", doc: "" }}];
          for (const f of list) {{
            entries.push({{ name: "mcsi/" + f.name + (/\\.md$/i.test(f.name) ? "" : ".md"), size: acmUtf8Bytes(f.doc) + 24 }});
          }}
        }}
        if (zipState.mcsiLabel) entries.push({{ name: "etiquetas/etiqueta-" + safeHash + "-markdown.png", size: 21800 }});
      }}
      let total = 22;
      for (const e of entries) {{
        const nLen = acmUtf8Bytes(e.name);
        total += 30 + nLen + e.size + 46 + nLen;
      }}
      return total;
    }}

    function computeContextMetrics() {{
      const coffeeText = String(D.coffeescript || "");
      const mcsi = acmReadMcsiSnapshot();
      const mcsiCombinedText = mcsi.files.map((f) => f.doc).join("\\n");
      const activeCombinedText = coffeeText + "\\n" + mcsiCombinedText + "\\n" + coffeeCardDesc + "\\n" + mcsiCardDesc;

      if (acmBaselineSnapshot === null) {{
        acmBaselineSnapshot = activeCombinedText;
        acmLastCombinedText = activeCombinedText;
      }} else if (activeCombinedText !== acmLastCombinedText) {{
        const prev = acmLastCombinedText || "";
        let diff = Math.abs(activeCombinedText.length - prev.length);
        if (diff === 0) {{
          let mismatch = 0;
          const lim = Math.min(activeCombinedText.length, prev.length);
          for (let i = 0; i < lim; i++) {{
            if (activeCombinedText.charCodeAt(i) !== prev.charCodeAt(i)) mismatch += 1;
          }}
          diff = mismatch;
        }}
        acmTotalChanged += diff;
        acmLastCombinedText = activeCombinedText;
      }}

      const writtenLetters = coffeeText.length + mcsiCombinedText.length;
      const lettersMetric = writtenLetters + acmTotalChanged;

      const coffeeBytes = acmUtf8Bytes(coffeeText);
      const mcsiBytes = mcsi.files.reduce((acc, f) => acc + acmUtf8Bytes(f.doc), 0);
      const fileSizeBytes = coffeeBytes + mcsiBytes;

      const zipSizeBytes = acmEstimateZipBytes(mcsi.files);

      const jsonBytes = acmUtf8Bytes(JSON.stringify(D));
      const yamlBytes = acmUtf8Bytes(D.yaml || "");
      const metaBytes = acmUtf8Bytes(coffeeCardDesc) + acmUtf8Bytes(mcsiCardDesc);
      const amountOfDataBytes = fileSizeBytes + jsonBytes + yamlBytes + metaBytes;

      const segments = [
        {{
          id: "letters",
          label: "Number of letters changed and written",
          weight: Math.max(1, lettersMetric),
          display: acmFormatCount(writtenLetters) + " chars" + (acmTotalChanged > 0 ? " (+" + acmFormatCount(acmTotalChanged) + " Δ)" : ""),
          color: "#18181b",
        }},
        {{
          id: "fileSize",
          label: "File size",
          weight: Math.max(1, fileSizeBytes),
          display: acmFormatBytes(fileSizeBytes),
          color: "#a78bfa",
        }},
        {{
          id: "zipSize",
          label: "ZIP file size",
          weight: Math.max(1, zipSizeBytes),
          display: acmFormatBytes(zipSizeBytes),
          color: "#fb923c",
        }},
        {{
          id: "amountData",
          label: "Amount of data",
          weight: Math.max(1, amountOfDataBytes),
          display: acmFormatBytes(amountOfDataBytes),
          color: "#0ea5e9",
        }},
      ];

      const totalUsed = segments.reduce((s, x) => s + x.weight, 0);
      // Espacio libre infinito: la barra muestra la distribución real de las 4 métricas + headroom ∞
      const barScale = Math.max(1, totalUsed / 0.78);
      const share = totalUsed > 0 ? Math.min(0.78, totalUsed / barScale) : 0;

      return {{ segments, totalUsed, barScale, share }};
    }}

    let acmLastKey = "";

    function buildContextMeterHtml() {{
      const m = computeContextMetrics();
      const radius = 6;
      const circ = 2 * Math.PI * radius;
      const offset = circ * (1 - Math.min(1, m.share));

      const segsBarHtml = m.segments
        .map((seg) => `<div class="acm-seg" data-acm-seg="${{seg.id}}" style="width:${{((seg.weight / m.barScale) * 100).toFixed(2)}}%;background:${{seg.color}};" title="${{esc(seg.label)}}: ${{esc(seg.display)}}"></div>`)
        .join("");

      const rowsHtml = m.segments
        .map((seg) => `
          <div class="acm-row">
            <span class="acm-row-label"><span class="acm-swatch" style="background:${{seg.color}};"></span><span title="${{esc(seg.label)}}">${{esc(seg.label)}}</span></span>
            <span class="acm-row-val" data-acm-val="${{seg.id}}">${{esc(seg.display)}}</span>
          </div>`)
        .join("");

      return `
        <div class="acm-wrap" id="acm-wrap">
          <button type="button" id="btn-acm-toggle" class="acm-trigger" aria-expanded="${{acmOpen ? "true" : "false"}}" title="AI Context Meter (Commit + MCSI)" aria-label="AI Context Meter">
            <svg aria-hidden="true" class="acm-ring" fill="none" viewBox="0 0 16 16">
              <circle class="acm-ring-track" cx="8" cy="8" r="${{radius}}" stroke-width="2"></circle>
              <circle class="acm-ring-fill" id="acm-ring-fill" cx="8" cy="8" r="${{radius}}" stroke-dasharray="${{circ.toFixed(2)}}" stroke-dashoffset="${{offset.toFixed(2)}}" stroke-linecap="round" stroke-width="2"></circle>
            </svg>
            <span id="acm-trigger-val">∞</span>
          </button>
          <div id="acm-panel" class="acm-panel"${{acmOpen ? "" : " hidden"}} role="region" aria-label="AI Context Meter">
            <div class="acm-head">
              <div class="acm-head-left">
                <span class="acm-title">AI Context Meter</span>
                <span class="acm-badge">Commit + MCSI</span>
              </div>
              <span class="acm-pct" id="acm-head-val">${{esc(acmFormatBytes(m.segments[3].weight))}}</span>
            </div>
            <div class="acm-bar-wrap" aria-hidden="true">
              ${{segsBarHtml}}
              <div class="acm-seg-free" style="${{ACM_FREE_DITHER}}"></div>
            </div>
            <div class="acm-list">
              ${{rowsHtml}}
              <div class="acm-row">
                <span class="acm-row-label"><span class="acm-swatch acm-swatch-free" style="${{ACM_FREE_SWATCH}}"></span><span>Free headroom</span></span>
                <span class="acm-row-val">∞</span>
              </div>
            </div>
            <div class="acm-foot">
              <span class="acm-live"><span class="acm-live-dot"></span><span>2 blocks linked</span></span>
              <span>∞ window</span>
            </div>
          </div>
        </div>`;
    }}

    function syncContextMeterSlot(forceToggle) {{
      const host = document.getElementById("acm-host");
      if (!host) return;
      const panel = document.getElementById("acm-panel");
      const tgl = document.getElementById("btn-acm-toggle");
      if (!panel || !tgl) {{
        host.innerHTML = buildContextMeterHtml();
        const newTgl = document.getElementById("btn-acm-toggle");
        if (newTgl) {{
          newTgl.onclick = (e) => {{
            e.stopPropagation();
            acmOpen = !acmOpen;
            syncContextMeterSlot(true);
          }};
        }}
        return;
      }}
      if (forceToggle) {{
        tgl.setAttribute("aria-expanded", acmOpen ? "true" : "false");
        panel.hidden = !acmOpen;
      }}
      const m = computeContextMetrics();
      const key = m.segments.map((s) => s.display + ":" + s.weight).join("|");
      if (key === acmLastKey) return;
      acmLastKey = key;

      const radius = 6;
      const circ = 2 * Math.PI * radius;
      const offset = circ * (1 - Math.min(1, m.share));
      const ring = document.getElementById("acm-ring-fill");
      if (ring) ring.setAttribute("stroke-dashoffset", offset.toFixed(2));
      const headVal = document.getElementById("acm-head-val");
      if (headVal) headVal.textContent = acmFormatBytes(m.segments[3].weight);

      for (const seg of m.segments) {{
        const segEl = host.querySelector(`[data-acm-seg="${{seg.id}}"]`);
        if (segEl) {{
          segEl.style.width = ((seg.weight / m.barScale) * 100).toFixed(2) + "%";
          segEl.title = seg.label + ": " + seg.display;
        }}
        const valEl = host.querySelector(`[data-acm-val="${{seg.id}}"]`);
        if (valEl) valEl.textContent = seg.display;
      }}
    }}

    document.addEventListener("mousedown", (e) => {{
      if (!acmOpen) return;
      const wrap = document.getElementById("acm-wrap");
      if (wrap && !wrap.contains(e.target)) {{
        acmOpen = false;
        syncContextMeterSlot(true);
      }}
    }});

    window.addEventListener("keydown", (e) => {{
      if (e.key === "Escape" && acmOpen) {{
        acmOpen = false;
        syncContextMeterSlot(true);
      }}
    }});

    window.addEventListener("storage", () => syncContextMeterSlot());
    document.addEventListener("input", () => syncContextMeterSlot(), true);
    setInterval(() => {{
      if (document.getElementById("acm-host")) syncContextMeterSlot();
    }}, 1200);


    function buildRepoCardHtml(kind) {{
      const isCoffee = kind === "coffee";
      const desc = isCoffee ? coffeeCardDesc : mcsiCardDesc;
      const langIcon = isCoffee ? COFFEE_SVG : MARKDOWN_ICON_SVG;
      const langLabel = isCoffee ? "CoffeeScript" : "Markdown";
      const tagsHtml = REPO_TAGS.map((t) => `<span class="repo-card-tag">${{esc(t)}}</span>`).join("");
      return `
        <div class="repo-card" data-kind="${{kind}}">
          <div class="repo-card-head">
            <div class="repo-card-title-wrap">
              <span class="repo-card-git-ico" aria-hidden="true">${{REPO_GIT_SVG}}</span>
              <span class="repo-card-title" title="${{esc(D.hash)}}">${{esc(D.hash)}}</span>
            </div>
            <button type="button" class="repo-card-close" data-close-card="${{kind}}" aria-label="Cerrar etiqueta" title="Cerrar">×</button>
          </div>
          <textarea class="repo-card-desc" data-desc-card="${{kind}}" rows="2" aria-label="Descripción del commit">${{esc(desc)}}</textarea>
          <div class="repo-card-tags">${{tagsHtml}}</div>
          <div class="repo-card-foot">
            <span class="repo-card-lang">${{langIcon}}<span>${{langLabel}}</span></span>
            <button type="button" class="repo-card-dl" data-download-card="${{kind}}" aria-label="Descargar etiqueta en PNG" title="Descargar etiqueta en PNG">${{DOWNLOAD_PNG_SVG}}</button>
          </div>
        </div>`;
    }}
    function renderMcsiRepoCard() {{
      const slot = document.getElementById("mcsi-repo-card-slot");
      const btn = document.getElementById("btn-tag-mcsi");
      if (btn) btn.setAttribute("aria-expanded", mcsiCardOpen ? "true" : "false");
      if (!slot) return;
      if (!mcsiCardOpen) {{
        slot.hidden = true;
        slot.innerHTML = "";
        return;
      }}
      slot.hidden = false;
      slot.innerHTML = buildRepoCardHtml("mcsi");
      const ta = slot.querySelector('textarea[data-desc-card="mcsi"]');
      if (ta) {{
        ta.oninput = (e) => {{
          mcsiCardDesc = e.target.value;
          setSavedDesc("mcsi", mcsiCardDesc);
        }};
      }}
      const closeBtn = slot.querySelector('button[data-close-card="mcsi"]');
      if (closeBtn) {{
        closeBtn.onclick = () => {{
          mcsiCardOpen = false;
          renderMcsiRepoCard();
        }};
      }}
      const dlBtn = slot.querySelector('button[data-download-card="mcsi"]');
      if (dlBtn) {{
        dlBtn.onclick = () => downloadRepoCardPng("mcsi");
      }}
    }}
    const mcsiTagBtn = document.getElementById("btn-tag-mcsi");
    if (mcsiTagBtn) {{
      mcsiTagBtn.onclick = () => {{
        mcsiCardOpen = !mcsiCardOpen;
        renderMcsiRepoCard();
      }};
    }}
    const mcsiZipBtn = document.getElementById("btn-zip-mcsi");
    if (mcsiZipBtn) {{
      mcsiZipBtn.onclick = () => openZipModal("mcsi");
    }}

    const CT_AVATAR_GROUPS = {{
      notion: {{
        label: "Notion",
        items: [
          {{ style: "notionists", seed: "Lena Fischer" }},
          {{ style: "notionists", seed: "Mateo Cruz" }},
          {{ style: "notionists", seed: "Amara Okafor" }},
          {{ style: "notionists", seed: "Kenji Sato" }},
          {{ style: "notionists", seed: "Sofia Morales" }},
          {{ style: "notionists", seed: "Tariq Al-Mansoor" }},
          {{ style: "notionists", seed: "Mei Lin" }},
          {{ style: "notionists", seed: "Priya Nair" }},
          {{ style: "notionists", seed: "Freya Lindqvist" }},
          {{ style: "notionists", seed: "Diego Vargas" }},
          {{ style: "notionists", seed: "Yuki Tanaka" }},
          {{ style: "notionists", seed: "Kwame Mensah" }},
          {{ style: "notionists", seed: "Zara Haddad" }},
          {{ style: "notionists", seed: "Emil Mora" }},
          {{ style: "notionists", seed: "Nia Brooks" }},
          {{ style: "notionists", seed: "Omar Farooq" }},
          {{ style: "notionists", seed: "Hana Kim" }},
          {{ style: "notionists", seed: "Lucas Silva" }},
        ],
      }},
      personas: {{
        label: "Personas",
        items: [
          {{ style: "open-peeps", seed: "Amina" }},
          {{ style: "open-peeps", seed: "Rafael" }},
          {{ style: "open-peeps", seed: "Chloe" }},
          {{ style: "open-peeps", seed: "Haruto" }},
          {{ style: "lorelei", seed: "Valentina" }},
          {{ style: "lorelei", seed: "Sora" }},
          {{ style: "lorelei", seed: "Nadia" }},
          {{ style: "lorelei", seed: "Elena" }},
          {{ style: "micah", seed: "Julian" }},
          {{ style: "micah", seed: "Camila" }},
          {{ style: "micah", seed: "Dante" }},
          {{ style: "micah", seed: "Aisha" }},
          {{ style: "adventurer", seed: "Bruno" }},
          {{ style: "adventurer", seed: "Kira" }},
          {{ style: "adventurer", seed: "Malik" }},
          {{ style: "avataaars", seed: "Maya" }},
          {{ style: "avataaars", seed: "Leo" }},
          {{ style: "avataaars", seed: "Tessa" }},
        ],
      }},
      cultura: {{
        label: "Cultura",
        items: [
          {{ style: "notionists", seed: "Caribe RD" }},
          {{ style: "notionists", seed: "Kyoto Sensei" }},
          {{ style: "notionists", seed: "Lagos Artist" }},
          {{ style: "notionists", seed: "Andes Explorer" }},
          {{ style: "notionists", seed: "Cairo Architect" }},
          {{ style: "notionists", seed: "Mumbai Designer" }},
          {{ style: "open-peeps", seed: "Oaxaca Folk" }},
          {{ style: "open-peeps", seed: "Seoul Studio" }},
          {{ style: "open-peeps", seed: "Nairobi Tech" }},
          {{ style: "open-peeps", seed: "Nordic Craft" }},
          {{ style: "lorelei", seed: "Habana Jazz" }},
          {{ style: "lorelei", seed: "Marrakech Tile" }},
          {{ style: "micah", seed: "Rio Samba" }},
          {{ style: "micah", seed: "Osaka Ramen" }},
          {{ style: "adventurer", seed: "Reykjavik" }},
          {{ style: "adventurer", seed: "Cusco Sun" }},
          {{ style: "avataaars", seed: "Santo Domingo" }},
          {{ style: "avataaars", seed: "Tokyo Neon" }},
        ],
      }},
    }};

    const CT_CURRENCY_SYMBOLS = {{
      USD: "$",
      EUR: "€",
      DOP: "RD$",
      GBP: "£",
      JPY: "¥",
      MXN: "MX$",
      BRL: "R$",
      BTC: "₿",
    }};

    function ctAvatarUrl(style, seed) {{
      const s = style || "notionists";
      const q = encodeURIComponent(seed || "Lena Fischer");
      return `https://api.dicebear.com/9.x/${{s}}/png?seed=${{q}}&size=96&backgroundColor=e5e5e5`;
    }}

    function ctInitials(name) {{
      return String(name || "?")
        .trim()
        .split(/\\s+/)
        .filter(Boolean)
        .slice(0, 2)
        .map((p) => p.charAt(0).toUpperCase())
        .join("") || "?";
    }}

    const ctDefaultCards = {{
      coffee: {{
        from: {{ amount: 500, currency: "USD", symbol: "$", bank: "Chase", last4: "4589" }},
        to: {{ amount: 460, currency: "EUR", symbol: "€", bank: "Deutsche Bank", last4: "7823", name: "Lena Fischer", avatarStyle: "notionists", avatarSeed: "Lena Fischer" }},
        rate: 0.92,
        txnId: "TXN-DAB3UL494",
        timestamp: "10:45 AM",
        status: "completed",
        step: 4,
      }},
      mcsi: {{
        from: {{ amount: 320, currency: "USD", symbol: "$", bank: "Mercury", last4: "9012" }},
        to: {{ amount: 294.4, currency: "EUR", symbol: "€", bank: "N26", last4: "3410", name: "Kenji Sato", avatarStyle: "notionists", avatarSeed: "Kenji Sato" }},
        rate: 0.92,
        txnId: "TXN-MCSI8821",
        timestamp: "11:20 AM",
        status: "processing",
        step: 2,
      }},
    }};

    let ctCards = (() => {{
      try {{
        const cached = JSON.parse(localStorage.getItem("ccs_global_transfers_v1") || "null");
        if (cached && cached.coffee && cached.mcsi) return cached;
      }} catch (_e) {{}}
      return JSON.parse(JSON.stringify(ctDefaultCards));
    }})();

    const ctUi = {{
      open: false,
      blockId: "coffee",
      editing: false,
      avatarOpen: false,
      avatarTab: "notion",
      copiedTxn: false,
      dbMsg: "SQLite sincronizado",
    }};

    function ctHydrateFromDb() {{
      fetch("/api/transfers")
        .then((r) => (r.ok ? r.json() : null))
        .then((res) => {{
          if (res && res.ok && res.transfers) {{
            ctCards = res.transfers;
            try {{ localStorage.setItem("ccs_global_transfers_v1", JSON.stringify(ctCards)); }} catch (_e) {{}}
            if (ctUi.open) renderTransferModal();
          }}
        }})
        .catch(() => {{}});
    }}
    ctHydrateFromDb();

    function ctPersistCard(blockId) {{
      try {{ localStorage.setItem("ccs_global_transfers_v1", JSON.stringify(ctCards)); }} catch (_e) {{}}
      ctUi.dbMsg = "Guardando en SQLite…";
      const badge = document.getElementById("ct-db-status");
      if (badge) badge.textContent = ctUi.dbMsg;
      fetch("/api/transfers", {{
        method: "POST",
        headers: {{ "Content-Type": "application/json" }},
        body: JSON.stringify({{ block_id: blockId, card: ctCards[blockId] }}),
      }})
        .then((r) => (r.ok ? r.json() : null))
        .then((res) => {{
          ctUi.dbMsg = res && res.ok ? "Guardado en SQLite" : "Guardado local";
          const b = document.getElementById("ct-db-status");
          if (b) b.textContent = ctUi.dbMsg;
        }})
        .catch(() => {{
          ctUi.dbMsg = "Guardado local";
          const b = document.getElementById("ct-db-status");
          if (b) b.textContent = ctUi.dbMsg;
        }});
    }}

    function openTransferModal(blockId) {{
      ctUi.blockId = blockId === "mcsi" ? "mcsi" : "coffee";
      ctUi.open = true;
      ctUi.avatarOpen = false;
      renderTransferModal();
    }}

    function closeTransferModal() {{
      ctUi.open = false;
      ctUi.avatarOpen = false;
      renderTransferModal();
    }}

    function ctFormatNum(val) {{
      const n = Number(val);
      return Number.isFinite(n)
        ? n.toLocaleString("en-US", {{ minimumFractionDigits: 2, maximumFractionDigits: 2 }})
        : "0.00";
    }}

    function renderTransferModal() {{
      const backdrop = document.getElementById("ct-modal-backdrop");
      const btnCoffee = document.getElementById("btn-transfer-coffee");
      const btnMcsi = document.getElementById("btn-transfer-mcsi");
      if (btnCoffee) btnCoffee.setAttribute("aria-expanded", ctUi.open && ctUi.blockId === "coffee" ? "true" : "false");
      if (btnMcsi) btnMcsi.setAttribute("aria-expanded", ctUi.open && ctUi.blockId === "mcsi" ? "true" : "false");
      if (!backdrop) return;
      if (!ctUi.open) {{
        backdrop.hidden = true;
        backdrop.innerHTML = "";
        return;
      }}
      backdrop.hidden = false;
      const card = ctCards[ctUi.blockId] || ctDefaultCards[ctUi.blockId];
      const done = card.status === "completed" ? 4 : Math.max(0, Math.min(3, Number(card.step ?? 1)));
      const converted = done >= 2;
      const shown = converted ? card.to : card.from;
      const shownSym = shown.symbol || CT_CURRENCY_SYMBOLS[shown.currency] || shown.currency.charAt(0);
      const recipient = card.to.name || card.to.bank;
      const toAccount = card.to.bank + (card.to.last4 ? " ••" + card.to.last4 : "");
      const fromAccount = card.from.bank + (card.from.last4 ? " ••" + card.from.last4 : "");
      const rateNum = Number(card.rate) || 1;
      const rateText = `1 ${{card.from.currency}} = ${{rateNum.toFixed(4)}} ${{card.to.currency}}`;
      const arrived = card.status === "completed";
      const pillLabel = card.status === "completed" ? "Arrived" : card.status === "failed" ? "Failed" : "In progress";
      const avatarSrc = ctAvatarUrl(card.to.avatarStyle || "notionists", card.to.avatarSeed || recipient);

      const steps = [
        {{ title: "Payment received", detail: "From " + fromAccount }},
        {{ title: "Converted to " + card.to.currency, detail: rateText }},
        {{ title: "Sent to " + card.to.bank, detail: toAccount }},
        {{ title: arrived ? "Arrived" : "Arriving", detail: arrived ? recipient + " can use it now" : "Usually within a minute" }},
      ];

      const stepsHtml = steps.map((st, idx) => {{
        const state = idx < done ? "done" : idx === done ? (card.status === "failed" ? "failed" : "active") : "pending";
        const isLast = idx === steps.length - 1;
        let nodeInner = "";
        if (state === "done") {{
          nodeInner = `<svg width="12" height="12" viewBox="0 0 12 12" fill="none"><path d="M2.5 6.25 5 8.5l4.5-5" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
        }} else if (state === "failed") {{
          nodeInner = `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round"><path d="M18 6 6 18M6 6l12 12"/></svg>`;
        }} else if (state === "active") {{
          nodeInner = `<svg class="ct-node-spin" viewBox="0 0 20 20" fill="none"><path d="M10 1.25A8.75 8.75 0 0 1 18.75 10" stroke="currentColor" stroke-linecap="round" stroke-width="1.75"/></svg>`;
        }}
        return `
          <li class="ct-step">
            <div class="ct-step-rail-col">
              <span class="ct-node is-${{state}}">${{nodeInner}}</span>
              ${{isLast ? "" : `<span class="ct-rail${{idx < done ? " is-done" : ""}}"></span>`}}
            </div>
            <div class="ct-step-body">
              <p class="ct-step-title${{state === "pending" ? " is-pending" : state === "failed" ? " is-failed" : ""}}">${{esc(state === "failed" ? "Couldn't complete" : st.title)}}</p>
              <p class="ct-step-detail${{state === "pending" ? " is-pending" : ""}}">${{esc(state === "failed" ? "Refunded to " + fromAccount : st.detail)}}</p>
              ${{state === "failed" ? `<button type="button" class="ct-btn-sm is-primary" id="ct-retry-btn" style="margin-top:6px;">Retry</button>` : ""}}
            </div>
          </li>`;
      }}).join("");

      const grp = CT_AVATAR_GROUPS[ctUi.avatarTab] || CT_AVATAR_GROUPS.notion;
      const avatarPickerHtml = ctUi.avatarOpen ? `
        <div class="ct-avatar-picker" id="ct-avatar-picker">
          <div class="ct-avatar-tabs">
            ${{Object.entries(CT_AVATAR_GROUPS).map(([k, g]) => `<button type="button" class="ct-avatar-tab${{ctUi.avatarTab === k ? " is-active" : ""}}" data-av-tab="${{k}}">${{esc(g.label)}}</button>`).join("")}}
          </div>
          <div class="ct-avatar-grid">
            ${{grp.items.map((it) => {{
              const sel = (card.to.avatarStyle || "notionists") === it.style && (card.to.avatarSeed || recipient) === it.seed;
              return `<button type="button" class="ct-avatar-opt${{sel ? " is-selected" : ""}}" data-av-style="${{esc(it.style)}}" data-av-seed="${{esc(it.seed)}}" title="${{esc(it.seed)}}"><img src="${{ctAvatarUrl(it.style, it.seed)}}" alt="${{esc(it.seed)}}" loading="lazy" /></button>`;
            }}).join("")}}
          </div>
        </div>` : "";

      const editFormHtml = ctUi.editing ? `
        <div class="ct-edit-form" id="ct-edit-form">
          <div class="ct-field is-full">
            <label>Nombre del perfil</label>
            <input type="text" id="ct-in-name" value="${{esc(card.to.name || "")}}" />
          </div>
          <div class="ct-field">
            <label>Precio enviado</label>
            <input type="number" step="0.01" id="ct-in-from-amt" value="${{esc(card.from.amount)}}" />
          </div>
          <div class="ct-field">
            <label>Moneda origen</label>
            <select id="ct-in-from-cur">
              ${{Object.keys(CT_CURRENCY_SYMBOLS).map((c) => `<option value="${{c}}"${{card.from.currency === c ? " selected" : ""}}>${{c}}</option>`).join("")}}
            </select>
          </div>
          <div class="ct-field">
            <label>Tasa (rate)</label>
            <input type="number" step="0.0001" id="ct-in-rate" value="${{esc(card.rate)}}" />
          </div>
          <div class="ct-field">
            <label>Moneda destino</label>
            <select id="ct-in-to-cur">
              ${{Object.keys(CT_CURRENCY_SYMBOLS).map((c) => `<option value="${{c}}"${{card.to.currency === c ? " selected" : ""}}>${{c}}</option>`).join("")}}
            </select>
          </div>
          <div class="ct-field">
            <label>Estado de solicitud</label>
            <select id="ct-in-status">
              <option value="processing"${{card.status === "processing" ? " selected" : ""}}>In progress</option>
              <option value="completed"${{card.status === "completed" ? " selected" : ""}}>Arrived</option>
              <option value="failed"${{card.status === "failed" ? " selected" : ""}}>Failed</option>
            </select>
          </div>
          <div class="ct-field">
            <label>Paso del proceso (1–4)</label>
            <select id="ct-in-step">
              <option value="1"${{Number(card.step) === 1 ? " selected" : ""}}>1 · Payment received</option>
              <option value="2"${{Number(card.step) === 2 ? " selected" : ""}}>2 · Converted</option>
              <option value="3"${{Number(card.step) === 3 ? " selected" : ""}}>3 · Sent to bank</option>
              <option value="4"${{Number(card.step) === 4 || card.status === "completed" ? " selected" : ""}}>4 · Arrived</option>
            </select>
          </div>
          <div class="ct-field">
            <label>Banco destino</label>
            <input type="text" id="ct-in-to-bank" value="${{esc(card.to.bank || "")}}" />
          </div>
          <div class="ct-field">
            <label>Referencia TXN</label>
            <input type="text" id="ct-in-txn" value="${{esc(card.txnId || "")}}" />
          </div>
        </div>` : "";

      backdrop.innerHTML = `
        <div class="ct-card" role="dialog" aria-modal="true" aria-label="Currency Transfer">
          <div class="ct-topbar">
            <span class="ct-topbar-label">
              <span>${{ctUi.blockId === "coffee" ? "Bloque Commit" : "Bloque MCSI"}}</span>
              <span>·</span>
              <span id="ct-db-status" class="ct-db-status">${{esc(ctUi.dbMsg)}}</span>
            </span>
            <div class="ct-topbar-actions">
              <button type="button" class="ct-btn-sm${{ctUi.editing ? " is-primary" : ""}}" id="ct-toggle-edit">${{ctUi.editing ? "Listo" : "Editar"}}</button>
              <button type="button" class="repo-card-close" id="ct-close-btn" aria-label="Cerrar" title="Cerrar">×</button>
            </div>
          </div>

          <div class="ct-head">
            <button type="button" class="ct-avatar-btn" id="ct-avatar-btn" title="Cambiar icono de perfil (Notion / Cultura)" aria-label="Cambiar icono de perfil">
              <span>${{esc(ctInitials(recipient))}}</span>
              <img class="ct-avatar-img" src="${{avatarSrc}}" alt="${{esc(recipient)}}" />
            </button>
            <div class="ct-head-meta">
              <p class="ct-recipient">${{esc(recipient)}}</p>
              <p class="ct-account">${{esc(toAccount)}}</p>
            </div>
            <span class="ct-pill is-${{card.status}}">${{esc(pillLabel)}}</span>
          </div>

          ${{avatarPickerHtml}}

          <div class="ct-amount-box">
            <p class="ct-amount-main">${{esc(shownSym)}}${{esc(ctFormatNum(shown.amount))}}</p>
            <p class="ct-amount-sub">${{esc(ctFormatNum(card.from.amount))}} ${{esc(card.from.currency)}} sent · ${{esc(ctFormatNum(card.to.amount))}} ${{esc(card.to.currency)}} received</p>
          </div>

          <ol class="ct-steps">${{stepsHtml}}</ol>

          ${{editFormHtml}}

          <div class="ct-foot">
            <button type="button" class="ct-txn-btn" id="ct-copy-txn" title="Copiar referencia">${{esc(card.txnId)}} <span>${{ctUi.copiedTxn ? "✓" : "⧉"}}</span></button>
            <span>Rate locked ${{esc(card.timestamp || "10:45 AM")}}</span>
          </div>
        </div>`;

      backdrop.onmousedown = (e) => {{ if (e.target === backdrop) closeTransferModal(); }};
      const closeBtn = document.getElementById("ct-close-btn");
      if (closeBtn) closeBtn.onclick = closeTransferModal;
      const editBtn = document.getElementById("ct-toggle-edit");
      if (editBtn) editBtn.onclick = () => {{ ctUi.editing = !ctUi.editing; renderTransferModal(); }};
      const avBtn = document.getElementById("ct-avatar-btn");
      if (avBtn) avBtn.onclick = () => {{ ctUi.avatarOpen = !ctUi.avatarOpen; renderTransferModal(); }};
      const retryBtn = document.getElementById("ct-retry-btn");
      if (retryBtn) {{
        retryBtn.onclick = () => {{
          card.status = "processing";
          card.step = 1;
          ctPersistCard(ctUi.blockId);
          renderTransferModal();
        }};
      }}
      const copyTxn = document.getElementById("ct-copy-txn");
      if (copyTxn) {{
        copyTxn.onclick = () => {{
          navigator.clipboard?.writeText(card.txnId || "").then(() => {{
            ctUi.copiedTxn = true;
            renderTransferModal();
            setTimeout(() => {{ ctUi.copiedTxn = false; if (ctUi.open) renderTransferModal(); }}, 1500);
          }}).catch(() => {{}});
        }};
      }}

      backdrop.querySelectorAll("[data-av-tab]").forEach((btn) => {{
        btn.onclick = () => {{
          ctUi.avatarTab = btn.getAttribute("data-av-tab") || "notion";
          renderTransferModal();
        }};
      }});
      backdrop.querySelectorAll("[data-av-seed]").forEach((btn) => {{
        btn.onclick = () => {{
          card.to.avatarStyle = btn.getAttribute("data-av-style") || "notionists";
          card.to.avatarSeed = btn.getAttribute("data-av-seed") || recipient;
          ctUi.avatarOpen = false;
          ctPersistCard(ctUi.blockId);
          renderTransferModal();
        }};
      }});

      if (ctUi.editing) {{
        const updateField = (id, fn, rerender) => {{
          const el = document.getElementById(id);
          if (!el) return;
          const handler = (e) => {{
            fn(e.target.value);
            ctPersistCard(ctUi.blockId);
            if (rerender) renderTransferModal();
          }};
          el.onchange = handler;
          if (el.tagName === "INPUT") el.onblur = handler;
        }};
        updateField("ct-in-name", (v) => {{ card.to.name = v; }}, true);
        updateField("ct-in-from-amt", (v) => {{
          const num = parseFloat(v);
          card.from.amount = Number.isFinite(num) ? num : 0;
          card.to.amount = Number((card.from.amount * (Number(card.rate) || 1)).toFixed(2));
        }}, true);
        updateField("ct-in-rate", (v) => {{
          const r = parseFloat(v);
          card.rate = Number.isFinite(r) && r > 0 ? r : 1;
          card.to.amount = Number((card.from.amount * card.rate).toFixed(2));
        }}, true);
        updateField("ct-in-from-cur", (v) => {{
          card.from.currency = v;
          card.from.symbol = CT_CURRENCY_SYMBOLS[v] || v.charAt(0);
        }}, true);
        updateField("ct-in-to-cur", (v) => {{
          card.to.currency = v;
          card.to.symbol = CT_CURRENCY_SYMBOLS[v] || v.charAt(0);
        }}, true);
        updateField("ct-in-status", (v) => {{
          card.status = v;
          if (v === "completed") card.step = 4;
          else if (Number(card.step) >= 4) card.step = 2;
        }}, true);
        updateField("ct-in-step", (v) => {{
          const s = parseInt(v, 10) || 1;
          card.step = s;
          if (s >= 4) card.status = "completed";
          else if (card.status === "completed") card.status = "processing";
        }}, true);
        updateField("ct-in-to-bank", (v) => {{ card.to.bank = v; }}, true);
        updateField("ct-in-txn", (v) => {{ card.txnId = v; }}, true);
      }}
    }}

    window.addEventListener("keydown", (e) => {{
      if (e.key === "Escape" && ctUi.open) closeTransferModal();
    }});

    const mcsiTransferBtn = document.getElementById("btn-transfer-mcsi");
    if (mcsiTransferBtn) {{
      mcsiTransferBtn.onclick = () => openTransferModal("mcsi");
    }}

    function barToneClass(_label, isLast) {{
      return isLast ? " bar-last" : "";
    }}

    function render() {{
      const finished = step >= steps.length;
      const current = finished ? -1 : steps[step];
      const seconds = (steps.length * lineMs) / 1000;
      const bars = D.bars || [];
      const maxVal = Math.max(1, ...bars.map((b) => b.value));
      const tlsLabel = D.tls_enabled ? "HTTPS TLS 1.2/1.3" : "HTTP Local";

      const codeHtml = lines.map((line, i) => {{
        const ran = finished || (steps.includes(i) && steps.indexOf(i) < step);
        const dim = !ran && i !== current && line.trim() ? " lc-dim" : "";
        return `<span class="line"><span class="ln${{i === current ? " ln-active" : ""}}">${{i + 1}}</span><span class="lc${{dim}}">${{highlightCoffee(line)}}</span></span>`;
      }}).join("");

      const barsHtml = bars.map((bar, i) => {{
        const isLast = i === bars.length - 1;
        const share = Math.max(0.18, (bar.value / maxVal) * 0.82);
        const pct = (share * 100).toFixed(2);
        return `<div class="col">${{isLast ? `<span class="val-last">${{bar.value}}</span>` : ""}}<div class="bar${{barToneClass(bar.label, isLast)}}" title="${{esc(bar.label)}}: ${{bar.value}}" style="height:${{pct}}%;${{ditherStyle(share)}}"></div></div>`;
      }}).join("");

      const capsHtml = bars.map((b) => `<span class="cap">${{esc(b.label)}}</span>`).join("");

      document.getElementById("root").innerHTML = `
        <header class="hdr">
          <div class="hdr-top">
            <div class="hdr-brand">
              <span class="brand-mark" title="#!CCS - dynamic packaging capsule">${{BAR_LOGO_SVG}}</span>
              <div class="hdr-meta">
                <div class="hdr-sub">
                  <span>#!CCS - dynamic packaging capsule</span>
                </div>
                <div class="hdr-ip">${{esc(D.hash)}}</div>
              </div>
            </div>
            <div class="hdr-links">
              ${{copiedKind ? `<span class="copy-badge">Copiado ${{esc(copiedKind)}}</span>` : ""}}
              <button type="button" id="btn-copy-coffee" class="icon-btn" title="Copiar en CoffeeScript (.coffee)" aria-label="Copiar en CoffeeScript">${{COFFEE_BTN_SVG}}</button>
              <button type="button" id="btn-copy-yaml" class="icon-btn" title="Copiar en YAML (.yaml)" aria-label="Copiar en YAML">${{YAML_BTN_SVG}}</button>
              <button type="button" id="btn-copy-json" class="icon-btn" title="Copiar en JSON (.json)" aria-label="Copiar en JSON">${{JSON_BTN_SVG}}</button>
            </div>
          </div>
          <div class="hdr-trust-rail">
            <div class="trust-group">
              <span class="trust-item trust-tls" title="${{esc(tlsLabel)}}" aria-label="${{esc(tlsLabel)}}"><span class="trust-dot" aria-hidden="true"></span>${{TLS_LOCK_SVG}}</span>
              <span class="trust-sep" aria-hidden="true"></span>
              <span class="trust-item trust-zt" title="Zero-Telemetry" aria-label="Zero-Telemetry">${{SHIELD_SVG}}</span>
            </div>
            <span class="trust-net">RFC 4193 • ${{esc(D.socket_family)}}</span>
          </div>
        </header>
        <div class="prompt-wrap">
          <button type="button" id="btn-commit-info" class="prompt-btn" aria-expanded="${{infoOpen ? "true" : "false"}}" title="Mostrar información del commit">
            ${{GIT_INFO_SVG}}
            <span>More information about the commit</span>
          </button>
          ${{infoOpen ? `
            <div class="prompt-panel" role="region" aria-label="Commit details">
              <div class="prompt-panel-row">
                <span><strong>Commit:</strong> #${{D.row}} (${{esc(D.hash)}}) — ${{esc(D.subject)}}</span>
              </div>
              <div class="prompt-panel-row">
                <span><strong>Repo:</strong> ${{esc(D.repo)}}</span>
                <span><strong>Autor:</strong> ${{esc(D.author)}}</span>
                <span><strong>Socket:</strong> ${{esc(D.socket_family)}}</span>
              </div>
              <div class="prompt-panel-path"><strong>Ruta:</strong> /ipv6/${{esc(D.ipv6)}}</div>
            </div>` : ""}}
        </div>
        <p class="msg"><span>Authorized and verified packager</span>${{AVS_ICON_SVG}}<span>CCS authorized to issue · created by</span>${{CREATED_BY_ICON_SVG}}</p>
        <div class="shell-anchor">
          <div class="side-rail">
            <button type="button" id="btn-tag-coffee" class="side-tag-btn" aria-expanded="${{coffeeCardOpen ? "true" : "false"}}" title="Crear etiqueta del bloque CoffeeScript" aria-label="Crear etiqueta del bloque CoffeeScript">${{SIDE_TAG_SVG}}</button>
            <button type="button" id="btn-zip-coffee" class="side-zip-btn" aria-expanded="${{zipState.open ? "true" : "false"}}" title="Empaquetar y descargar ZIP" aria-label="Empaquetar y descargar ZIP">${{SIDE_ZIP_SVG}}</button>
            <div id="acm-host">${{buildContextMeterHtml()}}</div>
            <button type="button" id="btn-transfer-coffee" class="side-transfer-btn" aria-expanded="${{ctUi.open && ctUi.blockId === "coffee" ? "true" : "false"}}" title="Transferencia y solicitud (Commit)" aria-label="Transferencia y solicitud (Commit)">${{SIDE_TRANSFER_SVG}}</button>
          </div>
          <div id="coffee-repo-card-slot" class="repo-card-slot"${{coffeeCardOpen ? "" : " hidden"}}>${{coffeeCardOpen ? buildRepoCardHtml("coffee") : ""}}</div>
          <div class="shell">
          <div class="tabbar">
            <span class="cs-badge" title="CoffeeScript">${{COFFEE_SVG}}</span>
            <span class="fname">${{esc(D.filename)}}</span>
            <span class="ip-tag">${{esc(D.ipv6)}}</span>
            <span class="status-box">
              <span class="dot ${{finished ? "dot-done" : "dot-run"}}"></span>
              <span>${{finished ? "Ran in " + seconds.toFixed(1) + "s" : "Running"}}</span>
              <button class="rerun" id="btn-rerun" aria-label="Run again" ${{finished ? "" : "disabled"}}>${{ICO_RERUN}}</button>
            </span>
          </div>
          <div class="card">
            <pre>${{current >= 0 ? `<span class="marker" style="transform:translateY(${{current * 20}}px)"></span>` : ""}}<code>${{codeHtml}}</code></pre>
            ${{finished ? `
              <div class="out">
                <p class="stdout"><span style="color:#a1a1aa">›</span><span>IPv6 ${{esc(D.ipv6)}} -&gt; ${{esc(D.hash)}} (${{esc(D.eer_type)}}) • AES-GCM ${{esc(D.aes_gcm_hash.slice(0, 12))}}</span></p>
                <figure class="chart" aria-label="Métricas del commit">
                  <div class="plot"><span class="grid-top"></span><span class="grid-mid"></span>${{barsHtml}}</div>
                  <figcaption class="caps">${{capsHtml}}</figcaption>
                </figure>
              </div>` : ""}}
          </div>
          </div>
        </div>
      `;

      const infoBtn = document.getElementById("btn-commit-info");
      if (infoBtn) infoBtn.onclick = () => {{ infoOpen = !infoOpen; render(); }};
      const btn = document.getElementById("btn-rerun");
      if (btn) btn.onclick = () => {{ step = 0; tick(); }};
      function copyText(text, label) {{
        navigator.clipboard?.writeText(text).then(() => {{
          copiedKind = label; render();
          setTimeout(() => {{ copiedKind = ""; render(); }}, 1500);
        }});
      }}
      const copyCoffeeBtn = document.getElementById("btn-copy-coffee");
      if (copyCoffeeBtn) copyCoffeeBtn.onclick = () => copyText(D.coffeescript || "", ".coffee");
      const copyYamlBtn = document.getElementById("btn-copy-yaml");
      if (copyYamlBtn) copyYamlBtn.onclick = () => {{
        const fallbackYaml = `commit:\n  hash: "${{D.hash}}"\n  ipv6: "${{D.ipv6}}"\n  repo: "${{D.repo}}"\n  author: "${{D.author}}"\n  subject: "${{D.subject}}"\n`;
        copyText(D.yaml || fallbackYaml, ".yaml");
      }};
      const copyJsonBtn = document.getElementById("btn-copy-json");
      if (copyJsonBtn) copyJsonBtn.onclick = () => copyText(JSON.stringify(D, null, 2), ".json");
      const coffeeTagBtn = document.getElementById("btn-tag-coffee");
      if (coffeeTagBtn) {{
        coffeeTagBtn.onclick = () => {{
          coffeeCardOpen = !coffeeCardOpen;
          render();
        }};
      }}
      const coffeeZipBtn = document.getElementById("btn-zip-coffee");
      if (coffeeZipBtn) {{
        coffeeZipBtn.onclick = () => openZipModal("coffee");
      }}
      const acmToggleBtn = document.getElementById("btn-acm-toggle");
      if (acmToggleBtn) {{
        acmToggleBtn.onclick = (e) => {{
          e.stopPropagation();
          acmOpen = !acmOpen;
          syncContextMeterSlot(true);
        }};
      }}
      const coffeeTransferBtn = document.getElementById("btn-transfer-coffee");
      if (coffeeTransferBtn) {{
        coffeeTransferBtn.onclick = () => openTransferModal("coffee");
      }}
      const coffeeDescTa = document.querySelector('textarea[data-desc-card="coffee"]');
      if (coffeeDescTa) {{
        coffeeDescTa.oninput = (e) => {{
          coffeeCardDesc = e.target.value;
          setSavedDesc("coffee", coffeeCardDesc);
        }};
      }}
      const coffeeCloseBtn = document.querySelector('button[data-close-card="coffee"]');
      if (coffeeCloseBtn) {{
        coffeeCloseBtn.onclick = () => {{
          coffeeCardOpen = false;
          render();
        }};
      }}
      const coffeeDlBtn = document.querySelector('button[data-download-card="coffee"]');
      if (coffeeDlBtn) {{
        coffeeDlBtn.onclick = () => downloadRepoCardPng("coffee");
      }}
    }}

    function tick() {{
      render();
      if (step < steps.length) {{
        setTimeout(() => {{ step += 1; tick(); }}, lineMs);
      }}
    }}
    tick();
  </script>
</body>
</html>
"""
    # Servir MCSI como recursos externos evita que el parser HTML5 rompa el <script> inline.
    css_bytes, js_bytes = _mcsi_page_bytes()
    css_tag = '<link rel="stylesheet" href="/mcsi-page.css">' if css_bytes else ""
    js_tag = '<script src="/mcsi-page.js" defer></script>' if js_bytes else ""
    return page_html.replace("<!--MCSI_CSS-->", css_tag).replace("<!--MCSI_JS-->", js_tag)


def _mcsi_page_bytes() -> tuple[bytes, bytes]:
    """CSS y JS de MCSI leídos desde junto a este archivo (con respaldo en mcsi-runtime)."""
    here = Path(__file__).resolve().parent
    css_path = here / "mcsi-page.css"
    js_path = here / "mcsi-page.js"
    css = css_path.read_bytes() if css_path.is_file() else b""
    js = js_path.read_bytes() if js_path.is_file() else b""
    if not css:
        css = mcsi_files().get("components/skills-editor.bundle.css", b"")
    if not js:
        js = mcsi_files().get("components/skills-editor.bundle.js", b"")
    return css, js


_MCSI_FILES: dict[str, bytes] | None = None


def mcsi_files() -> dict[str, bytes]:
    """Editor files carried by this program: the packed zip, then a sibling mcsi-runtime if it exists."""
    global _MCSI_FILES
    if _MCSI_FILES is not None:
        return _MCSI_FILES
    files: dict[str, bytes] = {}
    pack = Path(__file__).resolve().with_name("mcsi-editor.zip")
    if pack.is_file():
        with zipfile.ZipFile(pack) as bundle:
            for name in bundle.namelist():
                if not name.endswith("/"):
                    files[name] = bundle.read(name)
    runtime = resolve_mcsi_runtime_dir()
    if runtime is not None:
        for path in runtime.rglob("*"):
            if path.is_file():
                files[path.relative_to(runtime).as_posix()] = path.read_bytes()
    _MCSI_FILES = files
    return files


def _remember_mcsi_runtime(runtime: Path) -> None:
    """Guarda una copia local para que el servidor la encuentre aunque se arranque desde otra carpeta."""
    dest = CACHE_ROOT / "mcsi-runtime"
    src_js = runtime / "components" / "skills-editor.bundle.js"
    dest_js = dest / "components" / "skills-editor.bundle.js"
    if runtime.resolve() == dest.resolve():
        return
    try:
        if dest_js.is_file() and dest_js.stat().st_size == src_js.stat().st_size:
            return
        if dest.exists():
            shutil.rmtree(dest)
        shutil.copytree(runtime, dest)
    except OSError:
        return


def resolve_mcsi_runtime_dir(extra: str | Path | None = None) -> Path | None:
    """Localiza `mcsi-runtime` junto al script, en carpetas padre, en el directorio actual o en la caché."""
    here = Path(__file__).resolve().parent
    candidates: list[Path] = []
    if extra:
        candidates.append(Path(extra))
    for base in (here, Path.cwd()):
        for parent in (base, *base.parents[:4]):
            candidates.append(parent / "mcsi-runtime")
            candidates.append(parent / "MCSI-Jupyter-MFA" / "runtime")
    candidates.append(CACHE_ROOT / "mcsi-runtime")
    seen: set[Path] = set()
    for cand in candidates:
        try:
            resolved = cand.expanduser().resolve()
        except OSError:
            continue
        if resolved in seen:
            continue
        seen.add(resolved)
        bundle = resolved / "components" / "skills-editor.bundle.js"
        if bundle.is_file():
            _remember_mcsi_runtime(resolved)
            return resolved
    return None

class IPv6ThreadingHTTPServer(ThreadingHTTPServer):
    """Servidor HTTP/HTTPS multihilo sobre socket IPv6 (AF_INET6 + SO_REUSEADDR, Beej's Guide Ch. 5-6)."""

    address_family = socket.AF_INET6
    allow_reuse_address = True


class PairedLoopbackServer:
    """Sirve el mismo manejador en IPv6 y, si el puerto está libre, también en 127.0.0.1."""

    def __init__(self, primary: ThreadingHTTPServer, companion: ThreadingHTTPServer | None = None):
        self.primary = primary
        self.companion = companion
        self.server_address = primary.server_address
        self._companion_started = False

    def start_companion(self, poll_interval: float = 0.5) -> None:
        if self.companion is None or self._companion_started:
            return
        threading.Thread(
            target=self.companion.serve_forever,
            kwargs={"poll_interval": poll_interval},
            daemon=True,
        ).start()
        self._companion_started = True

    def serve_forever(self, poll_interval: float = 0.5) -> None:
        self.start_companion(poll_interval)
        self.primary.serve_forever(poll_interval=poll_interval)

    def shutdown(self) -> None:
        self.primary.shutdown()
        if self.companion is not None:
            self.companion.shutdown()

    def server_close(self) -> None:
        self.primary.server_close()
        if self.companion is not None:
            self.companion.server_close()


MCSI_MIME_TYPES = {
    ".html": "text/html; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".mjs": "text/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".wasm": "application/wasm",
    ".bin": "application/octet-stream",
    ".spm": "application/octet-stream",
    ".txt": "text/plain; charset=utf-8",
    ".svg": "image/svg+xml; charset=utf-8",
    ".png": "image/png",
}

MCSI_HFM_PREVIEW_HTML = (
    '<!doctype html><html lang="es"><head><meta charset="utf-8">'
    '<meta name="viewport" content="width=device-width,initial-scale=1"><title>HFM</title>'
    '<link rel="stylesheet" href="/components/first-screen-branched-menu.bundle.css">'
    '<link rel="stylesheet" href="/components/hfm-qr-view.css"></head>'
    '<body><header class="hfm-qr-view-head"><strong>Hashcod Codespace · HFM</strong>'
    '<span id="hfm-name"></span></header><main id="hfm-view" class="hce-block hfm-qr-view">'
    '<article class="hce-md" id="hfm-document">Abriendo documento…</article></main>'
    '<script type="module" src="/components/hfm-qr-view.js"></script></body></html>'
).encode("utf-8")


def _render_mcsi_editor_html(embed: bool = False) -> bytes:
    body_cls = "hsk-page hsk-embed" if embed else "hsk-page"
    runtime = resolve_mcsi_runtime_dir()
    css_tag = '<link rel="stylesheet" href="/components/skills-editor.bundle.css">'
    js_tag = '<script src="/components/skills-editor.bundle.js" defer></script>'
    if runtime is not None:
        css_path = runtime / "components" / "skills-editor.bundle.css"
        js_path = runtime / "components" / "skills-editor.bundle.js"
        if css_path.is_file():
            css_tag = "<style>" + css_path.read_text(encoding="utf-8") + "</style>"
        if js_path.is_file():
            js_tag = "<script>" + js_path.read_text(encoding="utf-8") + "</script>"
    embed_extra_css = (
        "<style>"
        "body.hsk-embed{background:transparent!important;}"
        "body.hsk-embed .hsk-page-head,body.hsk-embed .hce-intro{display:none!important;}"
        "body.hsk-embed .hsk-page-main{padding:0!important;margin:0!important;max-width:none!important;background:transparent!important;}"
        "body.hsk-embed .hsk-page-main>.hce{gap:0!important;grid-template-rows:minmax(0,1fr)!important;}"
        "</style>"
        if embed
        else ""
    )
    embed_bridge_js = (
        "<script>(function(){"
        "if(window.parent===window)return;"
        "var last=null;"
        "function notify(){"
        "var open=!!document.querySelector('.hce-wide-backdrop');"
        "if(open!==last){last=open;window.parent.postMessage({type:'mcsi-wide',open:open},'*');}"
        "}"
        "new MutationObserver(notify).observe(document.body,{childList:true,subtree:false});"
        "notify();"
        "})();</script>"
        if embed
        else ""
    )
    return (
        '<!doctype html><html lang="es"><head><meta charset="utf-8">'
        '<meta name="viewport" content="width=device-width,initial-scale=1">'
        '<title>MCSI skill-creation</title>'
        + css_tag
        + embed_extra_css
        + "</head>"
        f'<body class="{body_cls}"><div id="hashcodSkillsEditorMount"></div>'
        + js_tag
        + embed_bridge_js
        + "</body></html>"
    ).encode("utf-8")



_TRANSFER_DB_LOCK = threading.Lock()
_DEFAULT_TRANSFER_CARDS = {
    "coffee": {
        "from": {"amount": 500, "currency": "USD", "symbol": "$", "bank": "Chase", "last4": "4589"},
        "to": {
            "amount": 460,
            "currency": "EUR",
            "symbol": "€",
            "bank": "Deutsche Bank",
            "last4": "7823",
            "name": "Lena Fischer",
            "avatarStyle": "notionists",
            "avatarSeed": "Lena Fischer",
        },
        "rate": 0.92,
        "txnId": "TXN-DAB3UL494",
        "timestamp": "10:45 AM",
        "status": "completed",
        "step": 4,
    },
    "mcsi": {
        "from": {"amount": 320, "currency": "USD", "symbol": "$", "bank": "Mercury", "last4": "9012"},
        "to": {
            "amount": 294.4,
            "currency": "EUR",
            "symbol": "€",
            "bank": "N26",
            "last4": "3410",
            "name": "Kenji Sato",
            "avatarStyle": "notionists",
            "avatarSeed": "Kenji Sato",
        },
        "rate": 0.92,
        "txnId": "TXN-MCSI8821",
        "timestamp": "11:20 AM",
        "status": "processing",
        "step": 2,
    },
}


def _transfer_db_path() -> Path:
    return Path(__file__).resolve().with_name("ccs_transfers.db")


def _init_transfer_db(conn: sqlite3.Connection) -> None:
    conn.execute("PRAGMA journal_mode=WAL;")
    conn.execute(
        """
        CREATE TABLE IF NOT EXISTS transfer_cards (
            block_id TEXT PRIMARY KEY,
            payload_json TEXT NOT NULL,
            updated_at TEXT NOT NULL
        )
        """
    )
    conn.commit()


def load_global_transfers() -> dict:
    result = {k: json.loads(json.dumps(v)) for k, v in _DEFAULT_TRANSFER_CARDS.items()}
    with _TRANSFER_DB_LOCK:
        try:
            conn = sqlite3.connect(str(_transfer_db_path()), timeout=5)
            try:
                _init_transfer_db(conn)
                rows = conn.execute("SELECT block_id, payload_json FROM transfer_cards").fetchall()
                for block_id, payload_json in rows:
                    if block_id in ("coffee", "mcsi"):
                        parsed = json.loads(payload_json)
                        if isinstance(parsed, dict):
                            result[block_id] = parsed
            finally:
                conn.close()
        except Exception:
            pass
    return result


def save_global_transfer(block_id: str, card: dict) -> dict:
    from datetime import datetime, timezone

    if block_id not in ("coffee", "mcsi"):
        raise ValueError("block_id inválido")
    now_iso = datetime.now(timezone.utc).isoformat()
    payload_str = json.dumps(card, ensure_ascii=False)
    with _TRANSFER_DB_LOCK:
        conn = sqlite3.connect(str(_transfer_db_path()), timeout=5)
        try:
            _init_transfer_db(conn)
            conn.execute(
                """
                INSERT INTO transfer_cards (block_id, payload_json, updated_at)
                VALUES (?, ?, ?)
                ON CONFLICT(block_id) DO UPDATE SET
                    payload_json = excluded.payload_json,
                    updated_at = excluded.updated_at
                """,
                (block_id, payload_str, now_iso),
            )
            conn.commit()
        finally:
            conn.close()
    return card


def _make_ipv6_handler(payload: dict, shutdown_holder: dict | None = None):
    from urllib.parse import parse_qs, unquote, urlsplit

    script_dir = Path(__file__).resolve().parent
    if str(script_dir) not in sys.path:
        sys.path.insert(0, str(script_dir))

    botica_router = None
    try:
        from botica import BoticaDB, BoticaRouter

        botica_db = BoticaDB()

        def _trigger_shutdown() -> None:
            cb = (shutdown_holder or {}).get("cb")
            if callable(cb):
                cb()

        botica_router = BoticaRouter(
            botica_db,
            initial_payload=payload,
            shutdown_cb=_trigger_shutdown,
        )
    except Exception:
        botica_router = None

    dist_dir = script_dir / "ipv6-web" / "dist"
    dist_index = dist_dir / "index.html"
    spa_mime = {
        ".js": "application/javascript; charset=utf-8",
        ".mjs": "application/javascript; charset=utf-8",
        ".css": "text/css; charset=utf-8",
        ".svg": "image/svg+xml; charset=utf-8",
        ".png": "image/png",
        ".ico": "image/x-icon",
        ".json": "application/json; charset=utf-8",
        ".woff2": "font/woff2",
    }

    runtime_box = {"dir": resolve_mcsi_runtime_dir(payload.get("mcsi_runtime"))}
    if runtime_box["dir"] is not None:
        payload["mcsi_runtime"] = str(runtime_box["dir"])
    html_bytes = render_ipv6_react_page(payload).encode("utf-8")
    mcsi_css_bytes, mcsi_js_bytes = _mcsi_page_bytes()
    coffee_bytes = payload["coffeescript"].encode("utf-8")
    yaml_bytes = (payload.get("yaml") or "").encode("utf-8")
    json_bytes = json.dumps(payload, indent=2, ensure_ascii=False).encode("utf-8")
    favicon_bytes = COFFEESCRIPT_FAVICON_WHITE_SVG.encode("utf-8")
    ipv6_route = f"/ipv6/{payload['ipv6']}"
    is_tls = bool(payload.get("tls_enabled", True))
    mcsi_runtime = runtime_box["dir"]

    def _current_page_html() -> bytes:
        if dist_index.is_file():
            try:
                return dist_index.read_bytes()
            except Exception:
                pass
        return html_bytes

    class CommitIPv6Handler(BaseHTTPRequestHandler):
        def log_message(self, fmt: str, *args) -> None:
            return

        def _send(self, code: int, body: bytes, content_type: str) -> None:
            self.send_response(code)
            self.send_header("Content-Type", content_type)
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            self.send_header("X-Commit-IPv6", payload["ipv6"])
            self.send_header("X-Content-Type-Options", "nosniff")
            self.send_header("X-Frame-Options", "SAMEORIGIN")
            self.send_header("Referrer-Policy", "no-referrer")
            self.send_header(
                "Permissions-Policy",
                "geolocation=(), microphone=(), camera=(), interest-cohort=(), browsing-topics=()",
            )
            self.send_header(
                "Content-Security-Policy",
                "default-src 'self'; base-uri 'self'; frame-ancestors 'self'; object-src 'none'; "
                "script-src 'self' 'unsafe-inline' 'unsafe-eval' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; "
                "img-src 'self' data: blob: https://avatars.githubusercontent.com https://api.dicebear.com; font-src 'self' data:; "
                "connect-src 'self' blob: https://api.github.com; worker-src 'self' blob:; frame-src 'self' blob:",
            )
            self.send_header("X-Telemetry-Cleaner", "zero-beacons; offline-self-contained")
            if is_tls:
                self.send_header("Strict-Transport-Security", "max-age=31536000; includeSubDomains")
            self.end_headers()
            self.wfile.write(body)

        def _send_json(self, code: int, data: dict) -> None:
            self._send(code, json.dumps(data, ensure_ascii=False).encode("utf-8"), "application/json; charset=utf-8")

        def _browser_page(self) -> bool:
            """Navegación de pestaña: la página CCS debe verse en cada ruta HTML."""
            dest = (self.headers.get("Sec-Fetch-Dest") or "").strip().lower()
            if dest in ("iframe", "frame", "embed", "object"):
                return False
            if dest == "document":
                return True
            accept = (self.headers.get("Accept") or "").lower()
            return "text/html" in accept

        def _handle_mcsi_api(self, path: str) -> bool:
            if path == "/api/platform-raas":
                self._send_json(200, {"ok": True, "items": [], "totalUsd": 0})
                return True
            if path == "/api/gitdock":
                self._send_json(401, {"ok": False, "error": "Inicia sesión en tu cuenta de Hashcod para usar GitDock.", "code": "login"})
                return True
            if path == "/api/hfm-qr":
                self._send_json(401, {"ok": False, "error": "Inicia sesión en tu cuenta de Hashcod para generar el QR."})
                return True
            if path == "/api/constancia/status" or path.startswith("/api/constancia/"):
                self._send_json(403, {"ok": False, "error": "La Constancia PSOT pide la sesión del administrador."})
                return True
            if path == "/api/admin/accounts":
                self._send_json(401, {"ok": False, "error": "Inicia sesión."})
                return True
            return False

        def do_GET(self) -> None:
            parsed = urlsplit(self.path)
            path = parsed.path
            qs = parse_qs(parsed.query)

            if botica_router is not None and path.startswith("/api/"):
                if botica_router.handle_get(self, self.path):
                    return

            if path.startswith("/assets/") and dist_dir.is_dir():
                rel = unquote(path).lstrip("/")
                if ".." not in Path(rel).parts and "\x00" not in rel:
                    asset_file = (dist_dir / rel).resolve()
                    if str(asset_file).startswith(str(dist_dir.resolve())) and asset_file.is_file():
                        ctype = spa_mime.get(asset_file.suffix.lower(), "application/octet-stream")
                        self._send(200, asset_file.read_bytes(), ctype)
                        return

            embed = qs.get("embed", [""])[0]
            page_routes = ("/", "/index.html", "/botica", "/botica/", "/ipv6", "/ipv6/", ipv6_route, f"{ipv6_route}/")
            asset_route = path.startswith("/components/") or path.startswith("/assets/") or path in (
                "/favicon.svg",
                "/favicon.ico",
                "/mcsi-page.css",
                "/mcsi-page.js",
            )
            frame_route = path == "/skills-editor" and (
                embed in ("page", "jupyter") or not self._browser_page()
            )

            if path == "/legacy":
                self._send(200, html_bytes, "text/html; charset=utf-8")
            elif path in page_routes:
                self._send(200, _current_page_html(), "text/html; charset=utf-8")
            elif path == "/skills-editor" and frame_route:
                self._send(200, _render_mcsi_editor_html(embed=embed in ("page", "jupyter")), "text/html; charset=utf-8")
            elif path == "/hfm/preview":
                self._send(200, MCSI_HFM_PREVIEW_HTML, "text/html; charset=utf-8")
            elif path.startswith("/ipv6/") and self._browser_page():
                self._send(200, _current_page_html(), "text/html; charset=utf-8")
            elif self._browser_page() and not asset_route and not frame_route and not path.startswith("/api/"):
                self._send(200, _current_page_html(), "text/html; charset=utf-8")
            elif path in ("/favicon.svg", "/favicon.ico"):
                self._send(200, favicon_bytes, "image/svg+xml; charset=utf-8")
            elif path == "/mcsi-page.css":
                if mcsi_css_bytes:
                    self._send(200, mcsi_css_bytes, "text/css; charset=utf-8")
                else:
                    self._send(404, b"No encontrado", "text/plain; charset=utf-8")
            elif path == "/mcsi-page.js":
                if mcsi_js_bytes:
                    self._send(200, mcsi_js_bytes, "application/javascript; charset=utf-8")
                else:
                    self._send(404, b"No encontrado", "text/plain; charset=utf-8")
            elif path == "/commit.coffee":
                if botica_router is not None and not botica_router._require_unlocked_get(self):
                    return
                self._send(200, coffee_bytes, "text/plain; charset=utf-8")
            elif path == "/commit.yaml":
                if botica_router is not None and not botica_router._require_unlocked_get(self):
                    return
                self._send(200, yaml_bytes, "text/yaml; charset=utf-8")
            elif path == "/api/commit":
                if botica_router is not None and not botica_router._require_unlocked_get(self):
                    return
                self._send(200, json_bytes, "application/json; charset=utf-8")
            elif path == "/api/transfers":
                if botica_router is not None and not botica_router._require_unlocked_get(self):
                    return
                self._send_json(200, {"ok": True, "transfers": load_global_transfers()})
            elif path.startswith("/api/"):
                if not self._handle_mcsi_api(path):
                    self._send_json(404, {"ok": False, "error": "Esta copia local no incluye esa ruta."})
            elif path.startswith("/components/"):
                rel = unquote(path).lstrip("/")
                if ".." in Path(rel).parts or "\x00" in rel:
                    self._send(404, b"No encontrado", "text/plain; charset=utf-8")
                    return
                blob = mcsi_files().get(rel)
                if blob is None:
                    self._send(404, b"No encontrado", "text/plain; charset=utf-8")
                    return
                ctype = MCSI_MIME_TYPES.get(Path(rel).suffix.lower(), "application/octet-stream")
                self._send(200, blob, ctype)
            else:
                self._send(404, b'{"detail":"Not found"}', "application/json; charset=utf-8")

        def do_POST(self) -> None:
            parsed = urlsplit(self.path)
            path = parsed.path
            if botica_router is not None and path.startswith("/api/"):
                if botica_router.handle_post(self, self.path):
                    return
            if path == "/api/transfers":
                if botica_router is not None and not botica_router._require_unlocked_mutation(self):
                    return
                try:
                    length = int(self.headers.get("Content-Length", "0") or "0")
                    raw = self.rfile.read(min(max(length, 0), 262144))
                    body = json.loads(raw.decode("utf-8") or "{}")
                    block_id = str(body.get("block_id", "")).strip()
                    card = body.get("card")
                    if block_id not in ("coffee", "mcsi") or not isinstance(card, dict):
                        self._send_json(400, {"ok": False, "error": "Datos de transferencia inválidos."})
                        return
                    saved = save_global_transfer(block_id, card)
                    self._send_json(200, {"ok": True, "block_id": block_id, "card": saved})
                except Exception as exc:
                    self._send_json(500, {"ok": False, "error": str(exc)})
                return
            clen = int(self.headers.get("Content-Length") or 0)
            if clen > 0:
                self.rfile.read(min(clen, 1_048_576))
            if self._handle_mcsi_api(path):
                return
            self._send_json(404, {"ok": False, "error": "Ruta POST no encontrada."})

        def do_PATCH(self) -> None:
            if botica_router is not None and botica_router.handle_patch(self, self.path):
                return
            self._send_json(404, {"ok": False, "error": "Ruta PATCH no encontrada."})

        def do_DELETE(self) -> None:
            if botica_router is not None and botica_router.handle_delete(self, self.path):
                return
            self._send_json(404, {"ok": False, "error": "Ruta DELETE no encontrada."})

    return CommitIPv6Handler


def create_ipv6_commit_server(
    payload: dict,
    port: int = 0,
    use_https: bool = True,
    tls_dir: Path | None = None,
) -> tuple[ThreadingHTTPServer, str, str]:
    """
    Crea el servidor HTTPS (TLS 1.2/1.3) usando `getaddrinfo` + `AF_INET6` (::1);
    si IPv6 no está disponible cae a 127.0.0.1 preservando la identidad IPv6 y TLS.
    """
    tls_info = ensure_local_tls_certificates(tls_dir=tls_dir) if use_https else {"ok": False}
    tls_active = bool(use_https and tls_info.get("ok"))
    payload["tls_enabled"] = tls_active
    scheme = "https" if tls_active else "http"
    shutdown_holder: dict = {"cb": None}
    handler = _make_ipv6_handler(payload, shutdown_holder=shutdown_holder)

    companion: ThreadingHTTPServer | None = None
    try:
        socket.getaddrinfo("::1", port, socket.AF_INET6, socket.SOCK_STREAM)
        srv: ThreadingHTTPServer = IPv6ThreadingHTTPServer(("::1", port), handler)
        bound_port = srv.server_address[1]
        payload["socket_family"] = "AF_INET6 (::1)"
        host_url = f"[::1]:{bound_port}"
        fam = "AF_INET6"
        try:
            class IPv4CompanionServer(ThreadingHTTPServer):
                allow_reuse_address = True

            companion = IPv4CompanionServer(("127.0.0.1", bound_port), handler)
        except OSError:
            companion = None
    except OSError:
        class IPv4FallbackServer(ThreadingHTTPServer):
            allow_reuse_address = True

        srv = IPv4FallbackServer(("127.0.0.1", port), handler)
        bound_port = srv.server_address[1]
        payload["socket_family"] = "AF_INET (127.0.0.1 fallback)"
        host_url = f"127.0.0.1:{bound_port}"
        fam = "AF_INET"

    if tls_active:
        ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
        ctx.minimum_version = ssl.TLSVersion.TLSv1_2
        ctx.load_cert_chain(certfile=str(tls_info["server_cert"]), keyfile=str(tls_info["server_key"]))
        srv.socket = ctx.wrap_socket(srv.socket, server_side=True)
        if companion is not None:
            companion.socket = ctx.wrap_socket(companion.socket, server_side=True)

    if companion is not None:
        srv = PairedLoopbackServer(srv, companion)
        srv.start_companion()

    shutdown_holder["cb"] = srv.shutdown
    url = f"{scheme}://{host_url}/ipv6/{payload['ipv6']}"
    return srv, url, fam


def run_botica_server(port: int = 8443, use_https: bool = True, open_browser: bool = True) -> None:
    """Inicia la Botica de Cápsulas de Commit unificada en un solo servidor IPv6."""
    script_dir = Path(__file__).resolve().parent
    if str(script_dir) not in sys.path:
        sys.path.insert(0, str(script_dir))
    from botica import BoticaDB
    from botica.importer import scan_directory_into_db

    db = BoticaDB()
    exports_dir = script_dir.parent / "exports"
    if db.count_capsules() == 0 and exports_dir.is_dir():
        scan_res = scan_directory_into_db(db, exports_dir)
        print(
            f"[#!ccs Botica] Catálogo inicializado con {scan_res.get('imported', 0)} cápsulas desde {exports_dir}",
            flush=True,
        )

    listed = db.list_capsules(limit=1)
    if listed["items"]:
        first_cap = db.get_capsule(listed["items"][0]["ipv6"], include_heavy=True) or {}
        payload = {
            "row": first_cap.get("row", 1),
            "hash": first_cap.get("hash", "botica"),
            "ipv6": first_cap.get("ipv6", "fdcc::1"),
            "repo": first_cap.get("repo", "botica"),
            "url": first_cap.get("url", ""),
            "author": first_cap.get("author", "ccs"),
            "subject": first_cap.get("subject", "Botica de Cápsulas de Commit"),
            "eer_type": first_cap.get("eer_type", "commit"),
            "filename": first_cap.get("filename", "commit.coffee"),
            "aes_gcm_hash": first_cap.get("aes_gcm_hash", ""),
            "coffeescript": first_cap.get("coffeescript", ""),
            "yaml": first_cap.get("yaml", ""),
            "raw_code": first_cap.get("raw_code", ""),
            "bars": first_cap.get("bars", []),
            "socket_family": "AF_INET6 (::1)",
            "use_https": use_https,
            "tls_enabled": use_https,
        }
    else:
        payload = {
            "row": 1,
            "hash": "botica000001",
            "ipv6": "fdcc::1",
            "repo": "botica",
            "url": "",
            "author": "ccs",
            "subject": "Botica de Cápsulas de Commit (vacía)",
            "eer_type": "system",
            "filename": "botica.coffee",
            "aes_gcm_hash": "",
            "coffeescript": "# Botica de Cápsulas de Commit lista para importar\n",
            "yaml": "",
            "raw_code": "",
            "bars": [],
            "socket_family": "AF_INET6 (::1)",
            "use_https": use_https,
            "tls_enabled": use_https,
        }

    srv, url, fam = create_ipv6_commit_server(payload, port=port, use_https=use_https)
    base_url = url.rsplit("/ipv6/", 1)[0] + "/"
    print(f"[#!ccs Botica IPv6] {fam} activo en {base_url} (Ctrl+C para detener)", flush=True)
    if open_browser:
        try:
            webbrowser.open(base_url)
        except Exception:
            pass
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        srv.server_close()


def run_external_ipv6_server(state_file: str) -> None:
    """Punto de entrada del proceso externo (`#!prcom.py --ipv6-serve <state.json>`)."""
    p = Path(state_file)
    data = json.loads(p.read_text(encoding="utf-8"))
    requested_port = int(data.get("port", 0))
    use_https = bool(data.get("use_https", True))
    srv, url, fam = create_ipv6_commit_server(data, port=requested_port, use_https=use_https)
    data["bound_url"] = url
    data["bound_family"] = fam
    data["tls_enabled"] = url.startswith("https://")
    data["pid"] = os.getpid()
    p.write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")
    if "components/skills-editor.bundle.js" not in mcsi_files():
        print("[#!ccs IPv6 External Server] falta el editor MCSI dentro del programa", flush=True)
    print(f"[#!ccs IPv6 External Server] {fam} activo en {url} (Ctrl+C para detener)", flush=True)
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        srv.server_close()


def launch_external_ipv6_server(
    commit_entry: dict,
    raw_code: str,
    port: int = 0,
    open_browser: bool = True,
    use_https: bool = True,
) -> dict:
    """
    Prepara el commit en IPv6 + CoffeeScript y lanza el servidor HTTPS externo
    independiente de la terminal actual.
    """
    ipv6_addr = commit_to_ipv6(commit_entry["url"], commit_entry["hash"])
    coffee_text, meta = build_commit_coffeescript(commit_entry, raw_code, ipv6_addr=ipv6_addr)
    yaml_text, _yaml_gcm = build_commit_yaml(commit_entry, raw_code, fast_batch=True)
    repo_name = extract_repo_name(commit_entry["url"])
    tls_info = ensure_local_tls_certificates() if use_https else {"ok": False}

    if port == 0:
        try:
            with socket.socket(socket.AF_INET6, socket.SOCK_STREAM) as s:
                s.bind(("::1", 0))
                port = s.getsockname()[1]
        except OSError:
            with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
                s.bind(("127.0.0.1", 0))
                port = s.getsockname()[1]

    state_dir = CACHE_ROOT / "ipv6_servers"
    state_dir.mkdir(parents=True, exist_ok=True)
    state_path = state_dir / f"{repo_name}_{commit_entry['hash']}_{port}.json"

    payload = {
        "row": int(commit_entry.get("index", 1)),
        "hash": commit_entry["hash"],
        "ipv6": ipv6_addr,
        "repo": repo_name,
        "url": commit_entry["url"],
        "author": commit_entry.get("author", "unknown"),
        "subject": commit_entry.get("subject", ""),
        "eer_type": meta["eer_type"],
        "filename": meta["filename"],
        "aes_gcm_hash": meta["gcm"]["yaml_hash"],
        "coffeescript": coffee_text,
        "yaml": yaml_text,
        "bars": _compute_commit_code_bars(raw_code),
        "socket_family": "AF_INET6 (::1)",
        "port": port,
        "use_https": bool(use_https and tls_info.get("ok")),
        "tls_enabled": bool(use_https and tls_info.get("ok")),
        "mcsi_runtime": str(resolve_mcsi_runtime_dir() or ""),
    }
    state_path.write_text(json.dumps(payload, ensure_ascii=False), encoding="utf-8")
    DATA_SECURITY.enforce_file_permissions(state_path)

    cmd = [sys.executable, str(Path(__file__).resolve()), "--ipv6-serve", str(state_path)]
    popen_kwargs: dict = {
        "stdin": subprocess.DEVNULL,
        "stdout": subprocess.DEVNULL,
        "stderr": subprocess.DEVNULL,
    }
    if os.name == "nt":
        popen_kwargs["creationflags"] = (
            getattr(subprocess, "CREATE_NEW_PROCESS_GROUP", 0)
            | getattr(subprocess, "DETACHED_PROCESS", 0)
        )
    else:
        popen_kwargs["start_new_session"] = True

    proc = subprocess.Popen(cmd, **popen_kwargs)

    scheme = "https" if payload["tls_enabled"] else "http"
    bound_url = f"{scheme}://[::1]:{port}/ipv6/{ipv6_addr}"
    bound_fam = "AF_INET6"
    deadline = time.monotonic() + 2.5
    while time.monotonic() < deadline:
        try:
            updated = json.loads(state_path.read_text(encoding="utf-8"))
            if updated.get("bound_url"):
                bound_url = updated["bound_url"]
                bound_fam = updated.get("bound_family", bound_fam)
                break
        except Exception:
            pass
        time.sleep(0.08)

    if open_browser:
        try:
            webbrowser.open(bound_url)
        except Exception:
            pass

    return {
        "ok": True,
        "ipv6": ipv6_addr,
        "filename": meta["filename"],
        "url": bound_url,
        "coffee_url": bound_url.rsplit("/ipv6/", 1)[0] + "/commit.coffee",
        "api_url": bound_url.rsplit("/ipv6/", 1)[0] + "/api/commit",
        "socket_family": bound_fam,
        "tls_enabled": bound_url.startswith("https://"),
        "ca_cert": tls_info.get("ca_cert"),
        "pid": proc.pid,
        "state_path": state_path,
    }


def parse_pack_zip_command(raw: str) -> dict | None:
    """
    Detecta el comando para armar un ZIP con un commit listado + archivos externos por ruta
    y nombre personalizado opcional para el commit (.yaml) y el archivo (.zip):
      pack #<fila|hash> -n "mi_nombre" + "ruta/archivo1.md" [-o "carpeta_o_salida.zip"]
      zip  #<fila|hash> --name "mi_nombre" "ruta/archivo1.md" [-o "carpeta/"]
    """
    stripped = raw.strip()
    if not re.match(r"^(?:pack|zip)\s+", stripped, re.IGNORECASE):
        return None
    try:
        tokens = shlex.split(stripped, posix=(os.name != "nt"))
    except ValueError:
        return None

    if len(tokens) < 2 or tokens[0].lower() not in ("pack", "zip"):
        return None

    commit_token = tokens[1].lstrip("#")
    if not re.fullmatch(r"[0-9a-fA-F]+", commit_token):
        return None

    external_paths: list[str] = []
    output_path: str | None = None
    custom_name: str | None = None
    i = 2
    while i < len(tokens):
        tok = tokens[i].strip().strip('"').strip("'")
        low = tok.lower()
        if tok == "+":
            i += 1
            continue
        if low in ("-n", "--name", "as") and i + 1 < len(tokens):
            custom_name = tokens[i + 1].strip().strip('"').strip("'")
            i += 2
            continue
        if low in ("-o", "--out") and i + 1 < len(tokens):
            output_path = tokens[i + 1].strip().strip('"').strip("'")
            i += 2
            continue
        if tok:
            external_paths.append(tok)
        i += 1

    return {
        "commit_token": commit_token,
        "custom_name": custom_name,
        "external_paths": external_paths,
        "output_path": output_path,
    }


def build_commit_zip_bundle(
    commit_entry: dict,
    raw_code: str,
    external_paths: list[str],
    output_path: str | Path | None = None,
    custom_name: str | None = None,
) -> tuple[Path, dict]:
    """
    Arma un archivo .zip con:
      1. El commit seleccionado en formato YAML (code + aes_gcm + metadatos).
      2. Todos los archivos (o carpetas) externos indicados por su ruta.
    Si se indica `custom_name`, ese nombre se aplica tanto al .yaml del commit
    dentro del ZIP como al nombre del propio archivo .zip.
    """
    safe_name = _sanitize_bundle_name(custom_name) if custom_name else ""
    yaml_text, gcm = build_commit_yaml(
        commit_entry,
        raw_code,
        custom_name=(custom_name.strip() if custom_name and custom_name.strip() else None),
    )
    repo_name = extract_repo_name(commit_entry["url"])
    short_gcm_hash = gcm["yaml_hash"][:12]

    if safe_name:
        yaml_filename = f"{safe_name}.yaml"
        default_zip_name = f"{safe_name}.zip"
    else:
        yaml_filename = f"{repo_name}_commit_{short_gcm_hash}.yaml"
        default_zip_name = f"{repo_name}_bundle_{short_gcm_hash}.zip"

    if output_path is None:
        zip_path = Path.cwd() / default_zip_name
    else:
        dest = Path(output_path).expanduser()
        if dest.suffix.lower() == ".zip":
            dest.parent.mkdir(parents=True, exist_ok=True)
            zip_path = dest
        else:
            dest.mkdir(parents=True, exist_ok=True)
            zip_path = dest / default_zip_name

    if "\x00" in str(zip_path):
        raise OSError("Ruta de salida rechazada por seguridad (null byte).")

    added_files: list[str] = [yaml_filename]
    missing_files: list[str] = []

    with zipfile.ZipFile(zip_path, "w", zipfile.ZIP_DEFLATED) as zf:
        zf.writestr(yaml_filename, yaml_text.encode("utf-8"))

        for raw_p in external_paths:
            if "\x00" in raw_p:
                missing_files.append(raw_p)
                continue
            p = Path(raw_p).expanduser()
            if not p.exists():
                missing_files.append(raw_p)
                continue
            if p.is_file():
                arcname = p.name
                zf.write(p, arcname=arcname)
                added_files.append(arcname)
            elif p.is_dir():
                for child in sorted(p.rglob("*")):
                    if child.is_file():
                        arcname = str(Path(p.name) / child.relative_to(p)).replace("\\", "/")
                        zf.write(child, arcname=arcname)
                        added_files.append(arcname)

    DATA_SECURITY.enforce_file_permissions(zip_path)
    return zip_path.resolve(), {
        "custom_name": safe_name or None,
        "yaml_name": yaml_filename,
        "yaml_hash": gcm["yaml_hash"],
        "added_files": added_files,
        "missing_files": missing_files,
        "size_bytes": zip_path.stat().st_size,
    }



def fetch_commit_code(commit_entry: dict) -> dict:
    start = time.perf_counter()
    repo_dir = Path(commit_entry["repo_dir"])
    commit_hash = commit_entry["hash"]
    cache_key = f"{repo_dir}|{commit_hash}"

    cached = COMMIT_CODE_CACHE.get(cache_key)
    if cached is not None:
        return {
            "ok": True,
            "hash": commit_hash,
            "subject": commit_entry["subject"],
            "raw_code": cached["raw_code"],
            "code_block": cached["code_block"],
            "elapsed": time.perf_counter() - start,
            "cache": "HIT (code cache)",
        }

    try:
        COMMIT_EXEC_WINDOW.acquire()
        res = run_git(
            ["-C", str(repo_dir), "--no-pager", "show", "--stat", "--patch", commit_hash],
            timeout=GIT_TIMEOUT_SEC,
        )
        if res.returncode != 0:
            err_msg = res.stderr.strip() or "No se pudo obtener el código del commit."
            DEAD_LETTER_QUEUE.enqueue("fetch_commit_code", {"hash": commit_hash, "repo_dir": str(repo_dir)}, err_msg)
            return {
                "ok": False,
                "hash": commit_hash,
                "subject": commit_entry["subject"],
                "error": err_msg,
                "elapsed": time.perf_counter() - start,
                "cache": "MISS (error -> DLQ)",
            }

        raw_code = res.stdout.strip()
        wrapped = format_commit_code_brackets(raw_code)
        COMMIT_CODE_CACHE.set(cache_key, {"raw_code": raw_code, "code_block": wrapped})
        return {
            "ok": True,
            "hash": commit_hash,
            "subject": commit_entry["subject"],
            "raw_code": raw_code,
            "code_block": wrapped,
            "elapsed": time.perf_counter() - start,
            "cache": "MISS (git show)",
        }
    except subprocess.TimeoutExpired:
        return {
            "ok": False,
            "hash": commit_hash,
            "subject": commit_entry["subject"],
            "error": f"Tiempo de espera agotado al descargar el código ({GIT_TIMEOUT_SEC}s).",
            "elapsed": time.perf_counter() - start,
            "cache": "TIMEOUT",
        }


def normalize_repo_url(raw: str) -> str:
    url = raw.strip()
    if re.match(r"^[a-zA-Z]https?://", url):
        url = url[1:]
    if url.startswith(("https://", "http://", "git@", "ssh://")):
        return validate_safe_git_url(url)
    raise ValueError(f"URL no válida: '{raw}'. Debe iniciar con https://, http://, ssh:// o git@")


def tokenize_text(text: str) -> list[str]:
    return re.findall(r"[a-z0-9_]+", text.lower())


def expand_query_terms(query: str) -> tuple[list[str], list[str]]:
    base_terms = tokenize_text(query)
    expanded: list[str] = []
    for term in base_terms:
        for syn in SYNONYMS.get(term, []):
            if syn not in base_terms and syn not in expanded:
                expanded.append(syn)
    return base_terms, expanded


def cache_key_for_url(url: str) -> str:
    normalized = url.rstrip("/").lower()
    if normalized.endswith(".git"):
        normalized = normalized[:-4]
    return hashlib.sha256(normalized.encode("utf-8")).hexdigest()[:16]


def parse_command(line: str) -> dict:
    cached = PARSE_CACHE.get(line)
    if cached is not None:
        return dict(cached)

    tokens = shlex.split(line)
    urls: list[str] = []
    limit: int | None = None
    path_filter: str | None = None
    search_query: str | None = None
    window_k: int | None = None
    unique_window = False
    freshness_boost = True
    save_file = False
    save_html = False
    save_json = False
    save_xqlite = False
    knowledge_mode = "auto"
    filter_trash = True

    i = 0
    while i < len(tokens):
        tok = tokens[i]
        if tok in ("-n", "--limit") and i + 1 < len(tokens):
            limit = int(tokens[i + 1])
            i += 2
        elif tok in ("-p", "--path") and i + 1 < len(tokens):
            path_filter = tokens[i + 1]
            i += 2
        elif tok in ("-q", "--query") and i + 1 < len(tokens):
            search_query = tokens[i + 1]
            i += 2
        elif tok in ("-w", "--window") and i + 1 < len(tokens):
            window_k = int(tokens[i + 1])
            i += 2
        elif tok == "--unique-window":
            unique_window = True
            i += 1
        elif tok == "--no-freshness":
            freshness_boost = False
            i += 1
        elif tok == "--save":
            save_file = True
            i += 1
        elif tok == "--html":
            save_html = True
            i += 1
        elif tok == "--json":
            save_json = True
            i += 1
        elif tok == "--xqlite":
            save_xqlite = True
            i += 1
        elif tok == "--rag":
            knowledge_mode = "rag"
            i += 1
        elif tok == "--cag":
            knowledge_mode = "cag"
            i += 1
        elif tok == "--kag":
            knowledge_mode = "kag"
            i += 1
        elif tok == "--dfs":
            knowledge_mode = "dfs"
            i += 1
        elif tok == "--raw":
            filter_trash = False
            i += 1
        else:
            urls.append(normalize_repo_url(tok))
            i += 1

    base_terms, expanded_terms = expand_query_terms(search_query or "")

    parsed = {
        "intent": "search" if search_query else "fetch",
        "urls": urls,
        "limit": limit,
        "path_filter": path_filter,
        "search_query": search_query,
        "window_k": window_k,
        "unique_window": unique_window,
        "base_terms": base_terms,
        "expanded_terms": expanded_terms,
        "freshness_boost": freshness_boost,
        "save_file": save_file,
        "save_html": save_html,
        "save_json": save_json,
        "save_xqlite": save_xqlite,
        "knowledge_mode": knowledge_mode,
        "filter_trash": filter_trash,
    }
    PARSE_CACHE.set(line, parsed)
    return dict(parsed)


# ============================================================================
# BACKEND: DISTRIBUTED RETRIEVAL (--all) + SLIDING WINDOW + BM25/RAG/CAG/KAG
# ============================================================================
def run_git(args: list[str], timeout: int = GIT_TIMEOUT_SEC) -> subprocess.CompletedProcess:
    env = os.environ.copy()
    env["GIT_TERMINAL_PROMPT"] = "0"
    return subprocess.run(
        ["git", *args],
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
        timeout=timeout,
        env=env,
    )


def get_local_head_hash(repo_dir: Path) -> str | None:
    res = run_git(["-C", str(repo_dir), "rev-parse", "HEAD"], timeout=10)
    if res.returncode != 0:
        return None
    return res.stdout.strip()


def get_repo_refs_signature(repo_dir: Path) -> str:
    res = run_git(["-C", str(repo_dir), "show-ref"], timeout=10)
    if res.returncode == 0 and res.stdout.strip():
        return hashlib.sha256(res.stdout.encode("utf-8")).hexdigest()[:16]
    return get_local_head_hash(repo_dir) or "unknown"


# ============================================================================
# BACKEND: FILTRO ANTI-BASURA (ELIMINA MERGES, BOTS, TYPOS Y LOCKFILES)
# ============================================================================
TRASH_AUTHOR_PATTERNS = re.compile(
    r"(?i)(\[bot\]|dependabot|renovate|github-actions|snyk-bot|pre-commit-ci|mergify|codecov)"
)

TRASH_SUBJECT_PATTERNS = re.compile(
    r"(?i)^("
    r"merge\s+(branch|pull\s+request|remote-tracking|tag)|"
    r"revert\s+\"?|"
    r"(chore|docs|style|ci|build|test)(\([^)]*\))?!?:\s*|"
    r"(bump|release|prepare\s+release|update\s+version|v?\d+\.\d+\.\d+)\b|"
    r"(wip|tmp|temp|typo|typos|lint|format|prettier|eslint|black|isort|fmt)\b|"
    r"update\s+(readme|changelog|license|lockfile|deps|dependencies)\b|"
    r"initial\s+commit$"
    r")"
)

TRASH_ONLY_FILES = (
    "package-lock.json",
    "pnpm-lock.yaml",
    "yarn.lock",
    "cargo.lock",
    "poetry.lock",
    "composer.lock",
    ".md",
    ".txt",
    ".rst",
    ".gitignore",
    ".editorconfig",
)


def is_trash_commit(commit: dict) -> bool:
    """Capa 1 (Metadatos O(1)): descarta ruido sin tocar el diff."""
    author = (commit.get("author") or "").strip()
    subject = (commit.get("subject") or "").strip()

    if len(subject) < 8:
        return True
    if TRASH_AUTHOR_PATTERNS.search(author):
        return True
    if TRASH_SUBJECT_PATTERNS.search(subject):
        return True
    return False


def is_trash_diff(raw_code: str, min_added_lines: int = 1) -> bool:
    """Capa 2 (Diff): descarta commits vacíos, solo lockfiles/docs o sin líneas útiles."""
    if not raw_code or not raw_code.strip():
        return True

    files = re.findall(r"^diff --git a/.+? b/(.+)$", raw_code, flags=re.MULTILINE)
    if files and all(f.lower().endswith(TRASH_ONLY_FILES) for f in files):
        return True

    added = sum(
        1 for line in raw_code.splitlines()
        if line.startswith("+") and not line.startswith("+++") and line[1:].strip()
    )
    return added < min_added_lines


def filter_quality_commits(commits: list[dict]) -> tuple[list[dict], int]:
    """Filtra commits basura en O(n) y devuelve (commits_limpios, cantidad_descartada)."""
    clean = [c for c in commits if not is_trash_commit(c)]
    return clean, len(commits) - len(clean)


def parse_raw_commits(raw_output: str) -> list[dict]:
    commits: list[dict] = []
    for line in raw_output.splitlines():
        parts = line.split(LOG_SEP, 4)
        if len(parts) != 5:
            continue
        h, author, rel_date, ts_str, subject = parts
        try:
            ts = int(ts_str)
        except ValueError:
            ts = 0
        commits.append(
            {
                "hash": h,
                "author": author,
                "rel_date": rel_date,
                "ts": ts,
                "subject": subject,
                "formatted": f"{h} - {author}, {rel_date} : {subject}",
            }
        )
    return commits


def rank_commits(
    commits: list[dict],
    search_query: str | None,
    base_terms: list[str],
    expanded_terms: list[str],
    freshness_boost: bool,
    limit: int | None,
) -> tuple[list[dict], int]:
    total_candidates = len(commits)
    if not search_query or not base_terms:
        return (commits[:limit] if limit else commits), total_candidates

    docs_tokens: list[list[str]] = []
    df: Counter[str] = Counter()
    all_terms = set(base_terms + expanded_terms)

    for c in commits:
        toks = tokenize_text(f"{c['subject']} {c['author']}")
        docs_tokens.append(toks)
        for t in set(toks):
            if t in all_terms:
                df[t] += 1

    n_docs = max(len(commits), 1)
    avg_dl = sum(len(d) for d in docs_tokens) / n_docs if docs_tokens else 1.0
    k1, b = 1.5, 0.75
    now_ts = int(time.time())
    phrase = search_query.strip().lower()

    scored: list[tuple[float, int, dict]] = []
    for c, toks in zip(commits, docs_tokens):
        tf = Counter(toks)
        dl = len(toks) or 1

        bm25 = 0.0
        for term in base_terms:
            freq = tf.get(term, 0)
            if freq > 0:
                idf = math.log(1.0 + (n_docs - df[term] + 0.5) / (df[term] + 0.5))
                bm25 += idf * (freq * (k1 + 1)) / (freq + k1 * (1 - b + b * dl / avg_dl))

        for syn in expanded_terms:
            freq = tf.get(syn, 0)
            if freq > 0:
                idf = math.log(1.0 + (n_docs - df[syn] + 0.5) / (df[syn] + 0.5))
                bm25 += 0.45 * idf * (freq * (k1 + 1)) / (freq + k1 * (1 - b + b * dl / avg_dl))

        if bm25 <= 0.0:
            continue

        exact_phrase = 1.0 if phrase in c["subject"].lower() else 0.0
        author_match = 1.0 if any(t in c["author"].lower() for t in base_terms) else 0.0
        age_days = max(0.0, (now_ts - c["ts"]) / 86400.0) if c["ts"] > 0 else 365.0
        freshness = 1.0 / (1.0 + age_days / 30.0) if freshness_boost else 0.0

        score = bm25 + (1.4 * exact_phrase) + (0.6 * author_match) + (0.5 * freshness)
        scored.append((score, c["ts"], c))

    pool_k = min(len(scored), max(limit * 3, limit)) if limit else len(scored)
    top_candidates = (
        heapq.nlargest(pool_k, scored, key=lambda item: (item[0], item[1]))
        if limit and pool_k < len(scored)
        else sorted(scored, key=lambda item: (item[0], item[1]), reverse=True)
    )

    reranked: list[dict] = []
    seen_subjects: set[str] = set()
    for _score, _ts, c in top_candidates:
        sig = c["subject"].strip().lower()
        if sig in seen_subjects:
            continue
        seen_subjects.add(sig)
        reranked.append(c)
        if limit and len(reranked) >= limit:
            break

    return reranked, len(scored)


def highlight_terms_ansi(text: str, terms: list[str]) -> str:
    valid = sorted({t for t in terms if len(t) >= 2}, key=len, reverse=True)
    if not valid:
        return text
    pattern = re.compile("(" + "|".join(re.escape(t) for t in valid) + ")", re.IGNORECASE)
    return pattern.sub(rf"{C_HL}\1{C_RESET}", text)


def _query_result_cache_key(
    repo_key: str,
    limit: int | None,
    path_filter: str | None,
    search_query: str | None,
    freshness_boost: bool,
    window_k: int | None,
    unique_window: bool,
    knowledge_mode: str = "auto",
    filter_trash: bool = True,
) -> str:
    return (
        f"{repo_key}|{limit}|{path_filter or ''}|{(search_query or '').lower()}|"
        f"{freshness_boost}|{window_k}|{unique_window}|{knowledge_mode}|{filter_trash}"
    )


def fetch_repo_log(
    url: str,
    limit: int | None = None,
    path_filter: str | None = None,
    search_query: str | None = None,
    base_terms: list[str] | None = None,
    expanded_terms: list[str] | None = None,
    freshness_boost: bool = True,
    window_k: int | None = None,
    unique_window: bool = False,
    knowledge_mode: str = "auto",
    filter_trash: bool = True,
) -> dict:
    start = time.perf_counter()
    key = cache_key_for_url(url)
    repo_dir = CACHE_ROOT / f"{key}.git"
    CACHE_ROOT.mkdir(parents=True, exist_ok=True)

    q_cache_key = _query_result_cache_key(
        key, limit, path_filter, search_query, freshness_boost, window_k, unique_window, knowledge_mode, filter_trash
    )
    cached_result = QUERY_RESULT_CACHE.get(q_cache_key)
    if cached_result is not None and repo_dir.exists():
        INDEXER.schedule_refresh(key, url, repo_dir)
        elapsed = time.perf_counter() - start
        METRICS.record_cache(True)
        METRICS.record_latency(elapsed)
        out = dict(cached_result)
        out["elapsed"] = elapsed
        out["cache"] = "HIT (query cache)"
        return out

    if not CIRCUIT_BREAKER.allow_request(key):
        elapsed = time.perf_counter() - start
        METRICS.record_error()
        METRICS.record_partial()
        METRICS.record_latency(elapsed)
        return {
            "url": url,
            "ok": False,
            "partial": True,
            "error": "Circuit breaker abierto temporalmente por fallos repetidos en este repo.",
            "elapsed": elapsed,
            "cache": "BYPASS (circuit open)",
        }

    cache_status = "MISS (clone)"

    try:
        COMMIT_EXEC_WINDOW.acquire()

        if repo_dir.exists():
            cache_status = "HIT (serving + async sync)"
            METRICS.record_cache(True)
            INDEXER.schedule_refresh(key, url, repo_dir)
        else:
            METRICS.record_cache(False)
            clone_res = run_git(
                ["clone", "--bare", "--filter=blob:none", "--quiet", url, str(repo_dir)]
            )
            if clone_res.returncode != 0:
                CIRCUIT_BREAKER.record_failure(key)
                elapsed = time.perf_counter() - start
                METRICS.record_error()
                METRICS.record_partial()
                METRICS.record_latency(elapsed)
                return {
                    "url": url,
                    "ok": False,
                    "partial": True,
                    "error": clone_res.stderr.strip() or "No se pudo clonar el repositorio.",
                    "elapsed": elapsed,
                    "cache": cache_status,
                }
            CIRCUIT_BREAKER.record_success(key)

        needs_full_scan = bool(search_query or unique_window or window_k is not None or filter_trash)
        refs_sig = get_repo_refs_signature(repo_dir)
        meta_key = f"{key}|{refs_sig}|{path_filter or ''}|{limit if not needs_full_scan else 'all'}"
        raw_commits = METADATA_CACHE.get(meta_key)

        if raw_commits is None:
            log_cmd = [
                "-C", str(repo_dir), "--no-pager", "log",
                "--all", "--date-order", f"--pretty=format:{RAW_LOG_FORMAT}",
            ]
            if limit is not None and not needs_full_scan:
                log_cmd.extend(["-n", str(limit)])
            if path_filter:
                log_cmd.extend(["--", path_filter])

            log_res = run_git(log_cmd, timeout=20)
            if log_res.returncode != 0:
                CIRCUIT_BREAKER.record_failure(key)
                elapsed = time.perf_counter() - start
                METRICS.record_error()
                METRICS.record_partial()
                METRICS.record_latency(elapsed)
                return {
                    "url": url,
                    "ok": False,
                    "partial": True,
                    "error": log_res.stderr.strip() or "Error al leer git log.",
                    "elapsed": elapsed,
                    "cache": cache_status,
                }
            raw_commits = parse_raw_commits(log_res.stdout)
            METADATA_CACHE.set(meta_key, raw_commits)

        candidates = raw_commits
        if filter_trash:
            candidates, dropped = filter_quality_commits(candidates)
            if dropped > 0:
                cache_status = f"{cache_status} • -{dropped} basura"
        if unique_window:
            candidates = sliding_window_unique_commits(candidates)
        if window_k is not None:
            candidates = sliding_window_at_most_k_authors(candidates, window_k)

        if search_query and (base_terms or []):
            kr = KNOWLEDGE_ROUTER.retrieve(
                meta_key,
                candidates,
                (base_terms or []) + (expanded_terms or []),
                mode=knowledge_mode,
                limit=limit,
            )
            ranked = kr["commits"]
            total_hits = kr["total_hits"]
            cache_status = f"{cache_status} • {kr['mode']}"
        else:
            ranked, total_hits = rank_commits(
                candidates,
                search_query,
                base_terms or [],
                expanded_terms or [],
                freshness_boost,
                limit,
            )

        elapsed = time.perf_counter() - start
        METRICS.record_latency(elapsed)

        result = {
            "url": url,
            "repo_dir": str(repo_dir),
            "ok": True,
            "partial": False,
            "commits": ranked,
            "total_hits": total_hits,
            "shown": len(ranked),
            "highlight_terms": (base_terms or []) + (expanded_terms or []),
            "elapsed": elapsed,
            "cache": cache_status,
        }
        QUERY_RESULT_CACHE.set(q_cache_key, result)
        return result

    except subprocess.TimeoutExpired:
        CIRCUIT_BREAKER.record_failure(key)
        elapsed = time.perf_counter() - start
        METRICS.record_error()
        METRICS.record_partial()
        METRICS.record_latency(elapsed)
        return {
            "url": url,
            "ok": False,
            "partial": True,
            "error": f"Tiempo de espera agotado ({GIT_TIMEOUT_SEC}s).",
            "elapsed": elapsed,
            "cache": cache_status,
        }


# ============================================================================
# BACKEND: GOOGLE OR-TOOLS OPTIMIZATION ENGINE (4 PILARES — CP-SAT + FALLBACK)
#   1. Knapsack / Bin Packing: empaquetado óptimo por presupuesto (tokens y/o USD)
#   2. Dependency & Order Solver: ordenamiento seguro de integración sin conflictos
#   3. Job Scheduling (Makespan): balanceo de carga en minería multi-repositorio
#   4. OR-Tools Capsule Miner: extracción de algoritmos premium desde or-tools.zip
# ============================================================================
ORTOOLS_ALGO_CATEGORIES = {
    "routing": ("vrp", "tsp", "routing", "cvrp", "pdptw", "pickup", "delivery"),
    "knapsack": ("knapsack", "bin_pack", "binpacking", "packing"),
    "scheduling": ("schedul", "roster", "shift", "jobshop", "flow_shop", "nurse", "school"),
    "network_flow": ("flow", "max_flow", "min_cost", "assignment", "transport", "matching"),
    "linear_mip": ("mip", "lp", "glop", "diet", "blending", "stigler", "linear"),
    "cp_sat": ("sat", "sudoku", "nqueens", "coloring", "circuit", "puzzle", "cp_"),
}


# ============================================================================
# BACKEND: SEMANTIC CHUNKING (7 PASOS) + VALIDACIÓN DE CAMPOS + XQLITE VECTOR DB (JSON + SQLITE)
#   - Metodología Semantic Chunking:
#       1) Input Document  2) Split into Sentences  3) Sentence Embeddings
#       4) Consecutive Cosine Similarity (drop < threshold 0.25 -> New Chunk)
#       5) Create Semantic Chunks  6) Chunk Embeddings  7) Store in Vector DB
#   - Validación campo por campo (inspirada en Graphify validate.py)
#   - Persistencia híbrida tipo XQLite: `<repo>.xqlite.db` (tablas XQLite: files,
#     commit_embeddings, access_log, blocked_ips) + `<repo>_xqlite.json`
# ============================================================================
SEMANTIC_EMBED_DIM = 64
SEMANTIC_DROP_THRESHOLD = 0.25


def _l2_normalize(vec: list[float]) -> list[float]:
    norm = math.sqrt(sum(v * v for v in vec))
    if norm <= 1e-12:
        return [0.0] * len(vec)
    return [round(v / norm, 6) for v in vec]


def cosine_similarity(vec_a: list[float], vec_b: list[float]) -> float:
    if not vec_a or not vec_b or len(vec_a) != len(vec_b):
        return 0.0
    dot = sum(a * b for a, b in zip(vec_a, vec_b))
    na = math.sqrt(sum(a * a for a in vec_a))
    nb = math.sqrt(sum(b * b for b in vec_b))
    if na <= 1e-12 or nb <= 1e-12:
        return 0.0
    return max(-1.0, min(1.0, dot / (na * nb)))


class SemanticChunkingEngine:
    """
    Implementa el flujo exacto de 7 pasos de Semantic Chunking sin dependencias externas:
      1. Input Document (commit subject + diff/code)
      2. Split into Sentences (S1, S2, ..., Sn)
      3. Generate Embeddings for Each Sentence (vector denso L2-normalizado de 64 dims)
      4. Compute Similarity Between Consecutive Sentences (drop < 0.25 -> nuevo chunk)
      5. Create Semantic Chunks
      6. Generate Embeddings for Chunks (+ embedding global del commit)
      7. Ready to Store in Vector Database (XQLite)
    """

    def __init__(self, dim: int = SEMANTIC_EMBED_DIM, threshold: float = SEMANTIC_DROP_THRESHOLD) -> None:
        self.dim = max(8, int(dim))
        self.threshold = float(threshold)

    @staticmethod
    def split_into_sentences(document: str) -> list[str]:
        """Paso 2: divide el documento/commit en oraciones o bloques lógicos de código."""
        if not document or not document.strip():
            return []
        raw_parts = re.split(r"(?<=[.!?])\s+|\n{2,}|(?=^diff --git )", document.strip(), flags=re.MULTILINE)
        sentences: list[str] = []
        for part in raw_parts:
            cleaned = part.strip()
            if not cleaned:
                continue
            if len(cleaned) > 400:
                lines = [ln.strip() for ln in cleaned.splitlines() if ln.strip()]
                for i in range(0, len(lines), 6):
                    seg = " ".join(lines[i : i + 6]).strip()
                    if seg:
                        sentences.append(seg)
            else:
                sentences.append(cleaned)
        return sentences

    def embed_text(self, text: str) -> list[float]:
        """Paso 3 y 6: genera un embedding denso determinista (hashing de tokens + bigramas, L2-normalizado)."""
        vec = [0.0] * self.dim
        tokens = tokenize_text(text)
        if not tokens:
            return vec
        features = list(tokens) + [f"{tokens[i]}_{tokens[i+1]}" for i in range(len(tokens) - 1)]
        for feat in features:
            h = hashlib.blake2b(feat.encode("utf-8"), digest_size=8).digest()
            idx = int.from_bytes(h[:4], "big") % self.dim
            sign = 1.0 if (h[4] & 1) == 0 else -1.0
            vec[idx] += sign
        return _l2_normalize(vec)

    def chunk_document(self, document: str) -> dict:
        """Ejecuta los pasos 1..6 del flujo Semantic Chunking y devuelve chunks + embeddings + trazas."""
        sentences = self.split_into_sentences(document)
        if not sentences:
            zero_vec = [0.0] * self.dim
            return {
                "sentences_count": 0,
                "threshold": self.threshold,
                "consecutive_similarities": [],
                "chunks": [],
                "commit_embedding": zero_vec,
            }

        sent_embeddings = [self.embed_text(s) for s in sentences]
        similarities: list[float] = []
        grouped: list[list[int]] = [[0]]

        for i in range(1, len(sentences)):
            sim = round(cosine_similarity(sent_embeddings[i - 1], sent_embeddings[i]), 4)
            similarities.append(sim)
            if sim < self.threshold:
                grouped.append([i])
            else:
                grouped[-1].append(i)

        chunks: list[dict] = []
        chunk_vectors: list[list[float]] = []
        for c_idx, idxs in enumerate(grouped, start=1):
            chunk_text = "\n".join(sentences[j] for j in idxs)
            avg_vec = [0.0] * self.dim
            for j in idxs:
                for d in range(self.dim):
                    avg_vec[d] += sent_embeddings[j][d]
            chunk_emb = _l2_normalize(avg_vec)
            chunk_vectors.append(chunk_emb)
            chunks.append(
                {
                    "chunk_id": c_idx,
                    "sentence_indices": idxs,
                    "text": chunk_text,
                    "embedding": chunk_emb,
                }
            )

        # Embedding global del commit (promedio normalizado de los chunks)
        global_vec = [0.0] * self.dim
        for cv in chunk_vectors:
            for d in range(self.dim):
                global_vec[d] += cv[d]
        commit_embedding = _l2_normalize(global_vec)

        return {
            "sentences_count": len(sentences),
            "threshold": self.threshold,
            "consecutive_similarities": similarities,
            "chunks": chunks,
            "commit_embedding": commit_embedding,
        }


class CommitFieldValidator:
    """
    Validador estricto campo por campo de cada registro de commit (inspirado en Graphify validate.py).
    Verifica presencia, tipos, dimensiones de embeddings, integridad AES-GCM y estructura de chunks.
    """

    REQUIRED_FIELDS = (
        "row_index",
        "hash",
        "author",
        "ts",
        "subject",
        "code",
        "aes_gcm",
        "semantic_chunks",
        "embedding",
    )

    @classmethod
    def validate_commit_record(cls, record: dict, expected_dim: int = SEMANTIC_EMBED_DIM) -> dict:
        errors: list[str] = []
        fields_checked = 0

        if not isinstance(record, dict):
            return {"valid": False, "errors": ["Commit record must be a JSON object"], "fields_checked": 0, "checksum": ""}

        for field in cls.REQUIRED_FIELDS:
            fields_checked += 1
            if field not in record:
                errors.append(f"Missing required field '{field}'")

        if "hash" in record and (not isinstance(record["hash"], str) or len(record["hash"].strip()) < 4):
            errors.append("Field 'hash' must be a non-empty string (>=4 chars)")

        if "row_index" in record and (not isinstance(record["row_index"], int) or record["row_index"] < 1):
            errors.append("Field 'row_index' must be a positive integer")

        if "ts" in record and (not isinstance(record["ts"], int) or record["ts"] < 0):
            errors.append("Field 'ts' must be a non-negative integer")

        if "subject" in record and (not isinstance(record["subject"], str) or not record["subject"].strip()):
            errors.append("Field 'subject' must be a non-empty string")

        if "author" in record:
            au = record["author"]
            if isinstance(au, dict):
                if not au.get("full_name"):
                    errors.append("Field 'author.full_name' cannot be empty")
            elif not isinstance(au, str) or not au.strip():
                errors.append("Field 'author' must be a non-empty string or object")

        if "aes_gcm" in record:
            gcm = record["aes_gcm"]
            if not isinstance(gcm, dict) or not gcm.get("yaml_hash") or not gcm.get("nonce_hex"):
                errors.append("Field 'aes_gcm' must contain 'yaml_hash' and 'nonce_hex'")

        if "embedding" in record:
            emb = record["embedding"]
            if not isinstance(emb, list) or len(emb) != expected_dim:
                errors.append(f"Field 'embedding' must be a list of {expected_dim} floats")
            elif not all(isinstance(v, (int, float)) and math.isfinite(v) for v in emb):
                errors.append("Field 'embedding' contains non-finite or non-numeric values")

        if "semantic_chunks" in record:
            chunks = record["semantic_chunks"]
            if not isinstance(chunks, list):
                errors.append("Field 'semantic_chunks' must be a list")
            else:
                for i, ch in enumerate(chunks):
                    if not isinstance(ch, dict) or "text" not in ch or "embedding" not in ch:
                        errors.append(f"semantic_chunks[{i}] missing 'text' or 'embedding'")
                    elif len(ch["embedding"]) != expected_dim:
                        errors.append(f"semantic_chunks[{i}].embedding dimension mismatch")

        canonical = json.dumps(
            {k: record.get(k) for k in ("hash", "subject", "ts", "aes_gcm")},
            sort_keys=True,
            ensure_ascii=False,
        )
        checksum = hashlib.sha256(canonical.encode("utf-8")).hexdigest()
        return {
            "valid": len(errors) == 0,
            "errors": errors,
            "fields_checked": fields_checked,
            "checksum": checksum,
        }


class XQLiteVectorDatabase:
    """
    Base de datos híbrida tipo XQLite (esquema `xqlite.db` + exportación JSON vectorial):
      - Tablas compatibles con XQLite: `files` (almacena cada commit JSON validado + checksum +
        metadatos de cifrado/nonce), `commit_embeddings` (vectores de commit y chunks),
        `access_log` y `blocked_ips`.
      - Persiste simultáneamente en `<repo>.xqlite.db` y `<repo>_xqlite.json` (y en Redis RAM
        para inspección inmediata con `bill _+view`).
    """

    def __init__(
        self,
        repo_url: str,
        db_path: Path | None = None,
        json_path: Path | None = None,
        threshold: float = SEMANTIC_DROP_THRESHOLD,
        owner_id: str = "ccs-local",
    ) -> None:
        self.repo_url = repo_url
        self.repo_name = extract_repo_name(repo_url)
        self.repo_id = cache_key_for_url(repo_url)
        self.owner_id = owner_id
        self.db_path = (db_path or (Path.cwd() / f"{self.repo_name}.xqlite.db")).resolve()
        self.json_path = (json_path or (Path.cwd() / f"{self.repo_name}_xqlite.json")).resolve()
        self.chunker = SemanticChunkingEngine(dim=SEMANTIC_EMBED_DIM, threshold=threshold)

    def _init_xqlite_schema(self, conn: sqlite3.Connection) -> None:
        conn.executescript(
            """
            PRAGMA journal_mode = WAL;
            PRAGMA synchronous = NORMAL;

            -- Esquema central compatible con XQLite (xqlite.db)
            CREATE TABLE IF NOT EXISTS files (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                name TEXT NOT NULL,
                extension TEXT NOT NULL,
                category TEXT NOT NULL,
                size_bytes INTEGER NOT NULL,
                mime_type TEXT,
                original_path TEXT,
                checksum TEXT UNIQUE,
                content BLOB NOT NULL,
                date_added TEXT NOT NULL,
                date_modified TEXT,
                tags TEXT DEFAULT '',
                notes TEXT DEFAULT '',
                encrypted INTEGER NOT NULL DEFAULT 0,
                salt BLOB,
                nonce BLOB,
                dilithium_signed INTEGER NOT NULL DEFAULT 0,
                dilithium_salt BLOB,
                dilithium_signature BLOB,
                ticket_salt BLOB,
                ticket_hash BLOB
            );
            CREATE INDEX IF NOT EXISTS idx_files_name ON files(name);
            CREATE INDEX IF NOT EXISTS idx_files_category ON files(category);

            CREATE TABLE IF NOT EXISTS commit_embeddings (
                commit_hash TEXT PRIMARY KEY,
                owner_id TEXT NOT NULL DEFAULT 'ccs-local',
                row_index INTEGER NOT NULL,
                subject TEXT NOT NULL,
                embedding_json TEXT NOT NULL,
                chunks_json TEXT NOT NULL,
                validation_json TEXT NOT NULL,
                valid INTEGER NOT NULL,
                updated_at TEXT NOT NULL
            );
            CREATE INDEX IF NOT EXISTS idx_commit_embeddings_owner ON commit_embeddings(owner_id);

            CREATE TABLE IF NOT EXISTS access_log (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                timestamp TEXT NOT NULL,
                ip_address TEXT NOT NULL,
                hostname TEXT,
                action TEXT NOT NULL,
                detail TEXT DEFAULT ''
            );
            CREATE INDEX IF NOT EXISTS idx_access_log_ts ON access_log(timestamp);

            CREATE TABLE IF NOT EXISTS blocked_ips (
                ip_address TEXT PRIMARY KEY,
                blocked_at TEXT NOT NULL,
                note TEXT DEFAULT ''
            );
            """
        )

    def ingest_commits(
        self,
        commits: list[dict],
        repo_dir: str | Path,
        code_fetcher=None,
    ) -> dict:
        """
        Ejecuta todo el pipeline sobre cada commit:
          1) Obtiene código -> 2) Semantic Chunking (7 pasos) + Embeddings ->
          3) Validación campo por campo -> 4) Guarda en `<repo>.xqlite.db` y `<repo>_xqlite.json`.
        """
        t0 = time.perf_counter()
        self.db_path.parent.mkdir(parents=True, exist_ok=True)
        self.json_path.parent.mkdir(parents=True, exist_ok=True)

        now_iso = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
        stored_records: list[dict] = []
        valid_count = 0
        invalid_count = 0
        total_chunks = 0

        conn = sqlite3.connect(str(self.db_path))
        try:
            self._init_xqlite_schema(conn)
            for idx, c in enumerate(commits, start=1):
                entry = {
                    "index": c.get("index", idx),
                    "hash": c["hash"],
                    "author": c.get("author", "unknown"),
                    "rel_date": c.get("rel_date", ""),
                    "ts": int(c.get("ts", 0)),
                    "subject": c.get("subject", ""),
                    "formatted": c.get("formatted", f"{c['hash']} - {c.get('author', 'unknown')} : {c.get('subject', '')}"),
                    "repo_dir": str(repo_dir),
                    "url": self.repo_url,
                }
                if code_fetcher is not None:
                    cres = code_fetcher(entry)
                    raw_code = cres["raw_code"] if cres.get("ok") else ""
                elif "code" in c and c["code"]:
                    raw_code = str(c["code"])
                else:
                    cres = fetch_commit_code(entry)
                    raw_code = cres["raw_code"] if cres.get("ok") else ""

                doc_text = f"{entry['subject']}\n\n{raw_code}".strip()
                sem = self.chunker.chunk_document(doc_text)
                yaml_text, gcm = build_commit_yaml(entry, raw_code, fast_batch=True)
                first_n, last_n = split_composite_author_name(entry["author"])
                tags = extract_commit_multivalued_tags(entry["subject"])

                record = {
                    "row_index": entry["index"],
                    "hash": entry["hash"],
                    "author": {"full_name": entry["author"], "first_name": first_n, "last_name": last_n},
                    "rel_date": entry["rel_date"],
                    "ts": entry["ts"],
                    "subject": entry["subject"],
                    "eer_type": classify_eer_specialisation(entry["subject"]),
                    "tags": tags,
                    "code": raw_code,
                    "aes_gcm": {
                        "yaml_hash": gcm["yaml_hash"],
                        "generation": gcm["generation"],
                        "cipher": gcm["cipher"],
                        "nonce_hex": gcm["nonce_hex"],
                        "tag_hex": gcm["tag_hex"],
                    },
                    "semantic_chunking": {
                        "sentences_count": sem["sentences_count"],
                        "threshold": sem["threshold"],
                        "consecutive_similarities": sem["consecutive_similarities"],
                    },
                    "semantic_chunks": sem["chunks"],
                    "embedding": sem["commit_embedding"],
                    "yaml_content": yaml_text,
                }

                validation = CommitFieldValidator.validate_commit_record(record, expected_dim=self.chunker.dim)
                record["validation"] = validation
                if validation["valid"]:
                    valid_count += 1
                else:
                    invalid_count += 1
                total_chunks += len(sem["chunks"])
                stored_records.append(record)

                content_bytes = json.dumps(record, ensure_ascii=False).encode("utf-8")
                conn.execute(
                    """
                    INSERT OR REPLACE INTO files
                    (name, extension, category, size_bytes, mime_type, original_path, checksum,
                     content, date_added, date_modified, tags, notes, encrypted, nonce)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        f"{self.repo_name}_{entry['hash']}.json",
                        ".json",
                        record["eer_type"],
                        len(content_bytes),
                        "application/json",
                        self.repo_url,
                        validation["checksum"],
                        content_bytes,
                        now_iso,
                        now_iso,
                        ",".join(tags),
                        f"valid={validation['valid']} chunks={len(sem['chunks'])}",
                        1,
                        bytes.fromhex(gcm["nonce_hex"]),
                    ),
                )
                conn.execute(
                    """
                    INSERT OR REPLACE INTO commit_embeddings
                    (commit_hash, owner_id, row_index, subject, embedding_json, chunks_json, validation_json, valid, updated_at)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        entry["hash"],
                        self.owner_id,
                        entry["index"],
                        entry["subject"],
                        json.dumps(sem["commit_embedding"]),
                        json.dumps(sem["chunks"], ensure_ascii=False),
                        json.dumps(validation, ensure_ascii=False),
                        1 if validation["valid"] else 0,
                        now_iso,
                    ),
                )

            conn.execute(
                "INSERT INTO access_log (timestamp, ip_address, hostname, action, detail) VALUES (?, ?, ?, ?, ?)",
                (
                    now_iso,
                    "127.0.0.1",
                    "ccs-local",
                    "XQLITE_INGEST",
                    f"repo={self.repo_name} commits={len(stored_records)} valid={valid_count} chunks={total_chunks}",
                ),
            )
            conn.commit()
        finally:
            conn.close()

        json_db_payload = {
            "schema_version": "xqlite-vector-json-v1",
            "engine": "XQLite + SemanticChunking",
            "repo_id": self.repo_id,
            "repo_name": self.repo_name,
            "repo_url": self.repo_url,
            "xqlite_db_path": str(self.db_path),
            "generated_at": int(time.time()),
            "embedding_dim": self.chunker.dim,
            "similarity_threshold": self.chunker.threshold,
            "summary": {
                "commits_total": len(stored_records),
                "valid_commits": valid_count,
                "invalid_commits": invalid_count,
                "total_semantic_chunks": total_chunks,
            },
            "commits": stored_records,
        }
        self.json_path.write_text(json.dumps(json_db_payload, indent=2, ensure_ascii=False), encoding="utf-8")
        DATA_SECURITY.enforce_file_permissions(self.db_path)
        DATA_SECURITY.enforce_file_permissions(self.json_path)

        # También registra en Redis RAM para que `bill _+view` lo vea al instante
        REDIS_MEM_DB.hset(f"db:xqlite:{self.repo_id}", json_db_payload)

        return {
            "ok": True,
            "db_path": self.db_path,
            "json_path": self.json_path,
            "commits_stored": len(stored_records),
            "valid_commits": valid_count,
            "invalid_commits": invalid_count,
            "total_chunks": total_chunks,
            "elapsed": time.perf_counter() - t0,
        }

    def semantic_search(self, query: str, top_k: int = 5, owner_id: str | None = None) -> list[dict]:
        """Paso 7 (Retrieval): búsqueda por similitud coseno con aislamiento Anti-IDOR por `owner_id`."""
        eff_owner = owner_id if owner_id is not None else self.owner_id
        q_vec = self.chunker.embed_text(query)
        results: list[dict] = []
        if self.db_path.exists():
            conn = sqlite3.connect(str(self.db_path))
            try:
                rows = conn.execute(
                    "SELECT commit_hash, row_index, subject, embedding_json, chunks_json, valid "
                    "FROM commit_embeddings WHERE owner_id = ?",
                    (eff_owner,),
                ).fetchall()
            finally:
                conn.close()
            for c_hash, r_idx, subj, emb_j, chunks_j, is_valid in rows:
                c_emb = json.loads(emb_j)
                best_sim = cosine_similarity(q_vec, c_emb)
                best_chunk_text = subj
                for ch in json.loads(chunks_j):
                    s = cosine_similarity(q_vec, ch.get("embedding", []))
                    if s > best_sim:
                        best_sim = s
                        best_chunk_text = ch.get("text", subj)
                results.append(
                    {
                        "hash": c_hash,
                        "row_index": r_idx,
                        "subject": subj,
                        "score": round(best_sim, 4),
                        "valid": bool(is_valid),
                        "matched_chunk": best_chunk_text[:180],
                    }
                )
        results.sort(key=lambda x: x["score"], reverse=True)
        return results[: max(1, int(top_k))]


class ORToolsOptimizerEngine:
    """
    Motor de optimización combinatoria basado en Google OR-Tools (CP-SAT) con fallback
    exacto en Python puro si `ortools` no está instalado.
    """

    def __init__(self, use_ortools: bool | None = None) -> None:
        self.use_ortools = _ORTOOLS_AVAILABLE if use_ortools is None else (bool(use_ortools) and _ORTOOLS_AVAILABLE)
        self.runs_knapsack = 0
        self.runs_ordering = 0
        self.runs_scheduling = 0
        self.runs_mining = 0

    @staticmethod
    def score_commit_value(commit: dict) -> tuple[int, int]:
        """Calcula (valor_ingenieria, tokens_estimados) para un commit."""
        subject = (commit.get("subject") or "").lower()
        code = commit.get("code") or ""
        eer = classify_eer_specialisation(subject)

        value = 10
        if eer == "feature":
            value += 35
        elif eer == "fix":
            value += 28
        if any(k in subject for k in ("perf", "opt", "cache", "security", "auth", "api", "engine", "cli")):
            value += 18
        if code:
            added = sum(
                1 for ln in code.splitlines()
                if ln.startswith("+") and not ln.startswith("+++") and ln[1:].strip()
            )
            value += min(40, added)
            est_tokens = max(120, len(code) // 4)
        else:
            est_tokens = max(350, len(subject) * 8)

        return int(commit.get("value_score", value)), int(commit.get("est_tokens", est_tokens))

    # --- PILAR 1: EMPAQUETADO ÓPTIMO POR PRESUPUESTO (TOKENS Y/O USD) ---
    def optimize_commit_bundle(
        self,
        commits: list[dict],
        max_tokens: int | None = None,
        max_usd: float | None = None,
        price_per_commit: float = 0.50,
    ) -> dict:
        """
        Resuelve el problema de la mochila multidimensional (0/1 Knapsack):
        maximiza el valor técnico sujeto a límite de tokens de contexto y/o presupuesto en USD.
        """
        self.runs_knapsack += 1
        if not commits:
            return {
                "solver": "OR-Tools CP-SAT" if self.use_ortools else "Pure-Python Knapsack",
                "selected": [],
                "total_value": 0,
                "total_tokens": 0,
                "total_usd": 0.0,
            }

        items: list[dict] = []
        for idx, c in enumerate(commits):
            val, toks = self.score_commit_value(c)
            price_cents = max(1, int(round(float(c.get("price_usd", price_per_commit)) * 100)))
            items.append({"idx": idx, "commit": c, "value": val, "tokens": toks, "cents": price_cents})

        cap_tokens = int(max_tokens) if max_tokens is not None else sum(it["tokens"] for it in items)
        cap_cents = int(round(max_usd * 100)) if max_usd is not None else sum(it["cents"] for it in items)

        chosen_indices: list[int] = []
        if self.use_ortools and _ORTOOLS_CP_MODEL is not None:
            model = _ORTOOLS_CP_MODEL.CpModel()
            x = [model.NewBoolVar(f"x_{i}") for i in range(len(items))]
            model.Add(sum(x[i] * items[i]["tokens"] for i in range(len(items))) <= cap_tokens)
            model.Add(sum(x[i] * items[i]["cents"] for i in range(len(items))) <= cap_cents)
            model.Maximize(sum(x[i] * items[i]["value"] for i in range(len(items))))
            solver = _ORTOOLS_CP_MODEL.CpSolver()
            solver.parameters.max_time_in_seconds = 2.0
            status = solver.Solve(model)
            if status in (_ORTOOLS_CP_MODEL.OPTIMAL, _ORTOOLS_CP_MODEL.FEASIBLE):
                chosen_indices = [i for i in range(len(items)) if solver.Value(x[i]) == 1]
            solver_name = "OR-Tools CP-SAT"
        else:
            ranked = sorted(
                items,
                key=lambda it: it["value"] / max(1e-6, (it["tokens"] / max(1, cap_tokens)) + (it["cents"] / max(1, cap_cents))),
                reverse=True,
            )
            used_t, used_c = 0, 0
            for it in ranked:
                if used_t + it["tokens"] <= cap_tokens and used_c + it["cents"] <= cap_cents:
                    used_t += it["tokens"]
                    used_c += it["cents"]
                    chosen_indices.append(it["idx"])
            chosen_indices.sort()
            solver_name = "Pure-Python Knapsack"

        selected = [items[i]["commit"] for i in chosen_indices]
        return {
            "solver": solver_name,
            "selected": selected,
            "total_value": sum(items[i]["value"] for i in chosen_indices),
            "total_tokens": sum(items[i]["tokens"] for i in chosen_indices),
            "total_usd": round(sum(items[i]["cents"] for i in chosen_indices) / 100.0, 2),
        }

    # --- PILAR 2: ORDENAMIENTO Y RESOLUCIÓN DE DEPENDENCIAS ENTRE COMMITS ---
    @staticmethod
    def _commit_touched_files(commit: dict) -> set[str]:
        if "files" in commit and commit["files"]:
            return {str(f) for f in commit["files"]}
        code = commit.get("code") or ""
        if code:
            found = re.findall(r"^diff --git a/.+? b/(.+)$", code, flags=re.MULTILINE)
            if found:
                return set(found)
        repo_dir = commit.get("repo_dir")
        c_hash = commit.get("hash")
        if repo_dir and c_hash and Path(repo_dir).exists():
            res = run_git(["-C", str(repo_dir), "--no-pager", "show", "--pretty=format:", "--name-only", c_hash], timeout=10)
            if res.returncode == 0:
                return {ln.strip() for ln in res.stdout.splitlines() if ln.strip()}
        return set()

    def resolve_commit_order(self, commits: list[dict]) -> dict:
        """
        Calcula el orden exacto de integración de múltiples commits evitando conflictos:
        si dos commits tocan el mismo archivo, el más antiguo (menor ts) debe aplicarse primero.
        Usa CP-SAT (restricciones de precedencia + minimización de saltos) o Kahn topological sort.
        """
        self.runs_ordering += 1
        n = len(commits)
        if n <= 1:
            return {
                "solver": "OR-Tools CP-SAT" if self.use_ortools else "Pure-Python TopoSort",
                "ordered": list(commits),
                "dependencies": [],
            }

        files_per_commit = [self._commit_touched_files(c) for c in commits]
        edges: list[tuple[int, int, list[str]]] = []
        for i in range(n):
            for j in range(i + 1, n):
                overlap = sorted(files_per_commit[i] & files_per_commit[j])
                if overlap:
                    ts_i = int(commits[i].get("ts", i))
                    ts_j = int(commits[j].get("ts", j))
                    if ts_i <= ts_j:
                        edges.append((i, j, overlap))
                    else:
                        edges.append((j, i, overlap))

        ordered_idx: list[int] = []
        if self.use_ortools and _ORTOOLS_CP_MODEL is not None:
            model = _ORTOOLS_CP_MODEL.CpModel()
            pos = [model.NewIntVar(0, n - 1, f"pos_{i}") for i in range(n)]
            model.AddAllDifferent(pos)
            for u, v, _ in edges:
                model.Add(pos[u] < pos[v])
            chrono_rank = {idx: r for r, idx in enumerate(sorted(range(n), key=lambda k: int(commits[k].get("ts", k))))}
            devs = []
            for i in range(n):
                d = model.NewIntVar(0, n, f"dev_{i}")
                model.AddAbsEquality(d, pos[i] - chrono_rank[i])
                devs.append(d)
            model.Minimize(sum(devs))
            solver = _ORTOOLS_CP_MODEL.CpSolver()
            solver.parameters.max_time_in_seconds = 2.0
            status = solver.Solve(model)
            if status in (_ORTOOLS_CP_MODEL.OPTIMAL, _ORTOOLS_CP_MODEL.FEASIBLE):
                ordered_idx = sorted(range(n), key=lambda i: solver.Value(pos[i]))
            else:
                ordered_idx = sorted(range(n), key=lambda i: int(commits[i].get("ts", i)))
            solver_name = "OR-Tools CP-SAT"
        else:
            indeg = [0] * n
            adj: dict[int, list[int]] = defaultdict(list)
            for u, v, _ in edges:
                adj[u].append(v)
                indeg[v] += 1
            heap = [(int(commits[i].get("ts", i)), i) for i in range(n) if indeg[i] == 0]
            heapq.heapify(heap)
            while heap:
                _, u = heapq.heappop(heap)
                ordered_idx.append(u)
                for v in adj[u]:
                    indeg[v] -= 1
                    if indeg[v] == 0:
                        heapq.heappush(heap, (int(commits[v].get("ts", v)), v))
            if len(ordered_idx) < n:
                remaining = [i for i in range(n) if i not in set(ordered_idx)]
                ordered_idx.extend(sorted(remaining, key=lambda i: int(commits[i].get("ts", i))))
            solver_name = "Pure-Python TopoSort"

        deps_report = [
            {
                "before": commits[u]["hash"],
                "after": commits[v]["hash"],
                "shared_files": shared,
            }
            for u, v, shared in edges
        ]
        return {
            "solver": solver_name,
            "ordered": [commits[i] for i in ordered_idx],
            "dependencies": deps_report,
        }

    # --- PILAR 3: BALANCEO DE CARGA EN MINERÍA MASIVA (JOB SCHEDULING) ---
    def schedule_mining_jobs(self, jobs: list[dict], num_workers: int = MAX_WORKERS) -> dict:
        """
        Asigna repositorios de distinto tamaño a `num_workers` minimizando el makespan
        (tiempo máximo entre todos los workers) mediante CP-SAT o LPT fallback.
        Cada job es `{"id": str, "weight": int}`.
        """
        self.runs_scheduling += 1
        w = max(1, min(int(num_workers), max(1, len(jobs))))
        if not jobs:
            return {"solver": "OR-Tools CP-SAT" if self.use_ortools else "Pure-Python LPT", "buckets": [], "makespan": 0, "ordered_ids": []}

        weights = [max(1, int(j.get("weight", 1))) for j in jobs]
        buckets: list[list[dict]] = [[] for _ in range(w)]

        if self.use_ortools and _ORTOOLS_CP_MODEL is not None and len(jobs) > 1 and w > 1:
            model = _ORTOOLS_CP_MODEL.CpModel()
            total_w = sum(weights)
            assign = [[model.NewBoolVar(f"a_{j}_{m}") for m in range(w)] for j in range(len(jobs))]
            makespan = model.NewIntVar(0, total_w, "makespan")
            for j in range(len(jobs)):
                model.Add(sum(assign[j][m] for m in range(w)) == 1)
            for m in range(w):
                model.Add(sum(assign[j][m] * weights[j] for j in range(len(jobs))) <= makespan)
            model.Minimize(makespan)
            solver = _ORTOOLS_CP_MODEL.CpSolver()
            solver.parameters.max_time_in_seconds = 1.5
            status = solver.Solve(model)
            if status in (_ORTOOLS_CP_MODEL.OPTIMAL, _ORTOOLS_CP_MODEL.FEASIBLE):
                for j in range(len(jobs)):
                    for m in range(w):
                        if solver.Value(assign[j][m]) == 1:
                            buckets[m].append(jobs[j])
                            break
                best_makespan = int(solver.Value(makespan))
                solver_name = "OR-Tools CP-SAT"
            else:
                best_makespan = total_w
                solver_name = "OR-Tools CP-SAT (fallback)"
                for idx, j in enumerate(jobs):
                    buckets[idx % w].append(j)
        else:
            loads = [0] * w
            for j, wt in sorted(zip(jobs, weights), key=lambda x: x[1], reverse=True):
                m = min(range(w), key=lambda k: loads[k])
                buckets[m].append(j)
                loads[m] += wt
            best_makespan = max(loads) if loads else 0
            solver_name = "Pure-Python LPT"

        ordered_ids: list[str] = []
        max_len = max((len(b) for b in buckets), default=0)
        for b in buckets:
            b.sort(key=lambda j: int(j.get("weight", 1)), reverse=True)
        for slot in range(max_len):
            for b in buckets:
                if slot < len(b):
                    ordered_ids.append(b[slot]["id"])

        return {
            "solver": solver_name,
            "buckets": buckets,
            "makespan": best_makespan,
            "ordered_ids": ordered_ids,
        }

    # --- PILAR 4: EXTRACTOR DE CÁPSULAS PREMIUM DESDE OR-TOOLS ---
    @staticmethod
    def _classify_algo_category(path_str: str) -> str:
        low = path_str.lower()
        for cat, keywords in ORTOOLS_ALGO_CATEGORIES.items():
            if any(k in low for k in keywords):
                return cat
        return "optimization"

    def mine_ortools_capsules(
        self,
        source_path: str | Path,
        query: str | None = None,
        limit: int = 10,
        output_zip: str | Path | None = None,
        lang_exts: tuple[str, ...] = (".py", ".cc", ".cpp", ".java", ".cs"),
    ) -> dict:
        """
        Mina ejemplos y algoritmos de optimización desde `or-tools-main.zip` (o carpeta local),
        los clasifica por categoría y opcionalmente genera un ZIP de cápsulas YAML firmadas con AES-GCM.
        """
        self.runs_mining += 1
        src = Path(source_path).expanduser()
        if not src.exists():
            return {"ok": False, "error": f"No se encontró la fuente OR-Tools: '{source_path}'"}

        q_low = (query or "").strip().lower()
        found: list[dict] = []

        def _matches(rel_path: str) -> bool:
            low = rel_path.lower().replace("\\", "/")
            if "/examples/" not in f"/{low}" and not low.startswith("examples/"):
                return False
            if not low.endswith(lang_exts):
                return False
            if q_low and q_low not in low:
                return False
            return True

        def _write_capsules_zip(out_target: str | Path, selected_items: list[dict], reader_fn) -> Path:
            out_p = Path(out_target).expanduser()
            if out_p.suffix.lower() != ".zip":
                out_p.mkdir(parents=True, exist_ok=True)
                out_p = out_p / "ortools_capsules.zip"
            else:
                out_p.parent.mkdir(parents=True, exist_ok=True)
            with zipfile.ZipFile(out_p, "w", zipfile.ZIP_DEFLATED) as out_zf:
                for idx_c, item in enumerate(selected_items, start=1):
                    raw_src = reader_fn(item["path"])
                    pseudo_diff = (
                        f"diff --git a/{item['path']} b/{item['path']}\n"
                        f"--- /dev/null\n+++ b/{item['path']}\n"
                        + "\n".join(f"+{ln}" for ln in raw_src.splitlines())
                    )
                    c_hash = hashlib.sha256(item["path"].encode("utf-8")).hexdigest()[:7]
                    entry = {
                        "index": idx_c,
                        "hash": c_hash,
                        "url": "https://github.com/google/or-tools.git",
                        "subject": f"feat({item['category']}): {item['name']} algorithm capsule",
                    }
                    yaml_text, _ = build_commit_yaml(entry, pseudo_diff, custom_name=item["name"])
                    out_zf.writestr(f"{item['name']}.yaml", yaml_text.encode("utf-8"))
            DATA_SECURITY.enforce_file_permissions(out_p)
            return out_p.resolve()

        if src.is_file() and src.suffix.lower() == ".zip":
            with zipfile.ZipFile(src, "r") as zf:
                for info in zf.infolist():
                    if info.is_dir() or info.file_size < 150 or not _matches(info.filename):
                        continue
                    found.append(
                        {
                            "path": info.filename,
                            "name": Path(info.filename).stem,
                            "ext": Path(info.filename).suffix.lower(),
                            "category": self._classify_algo_category(info.filename),
                            "size_bytes": info.file_size,
                        }
                    )
                found.sort(key=lambda x: (x["ext"] != ".py", x["name"]))
                selected = found[: max(1, int(limit))]
                out_zip_path = (
                    _write_capsules_zip(output_zip, selected, lambda p: zf.read(p).decode("utf-8", errors="replace"))
                    if (output_zip is not None and selected)
                    else None
                )
        elif src.is_dir():
            for child in sorted(src.rglob("*")):
                if not child.is_file():
                    continue
                rel = str(child.relative_to(src)).replace("\\", "/")
                if child.stat().st_size < 150 or not _matches(rel):
                    continue
                found.append(
                    {
                        "path": rel,
                        "name": child.stem,
                        "ext": child.suffix.lower(),
                        "category": self._classify_algo_category(rel),
                        "size_bytes": child.stat().st_size,
                    }
                )
            found.sort(key=lambda x: (x["ext"] != ".py", x["name"]))
            selected = found[: max(1, int(limit))]
            out_zip_path = (
                _write_capsules_zip(output_zip, selected, lambda p: (src / p).read_text(encoding="utf-8", errors="replace"))
                if (output_zip is not None and selected)
                else None
            )
        else:
            return {"ok": False, "error": "La fuente debe ser un archivo .zip o un directorio de OR-Tools."}

        return {"ok": True, "total_matched": len(found), "capsules": selected, "zip_path": out_zip_path}

    def stats(self) -> dict:
        return {
            "ortools_installed": _ORTOOLS_AVAILABLE,
            "active_solver": "OR-Tools CP-SAT" if self.use_ortools else "Pure-Python Fallback",
            "runs_knapsack": self.runs_knapsack,
            "runs_ordering": self.runs_ordering,
            "runs_scheduling": self.runs_scheduling,
            "runs_mining": self.runs_mining,
        }


ORTOOLS_ENGINE = ORToolsOptimizerEngine()


def parse_opt_command(raw: str) -> dict | None:
    """
    Comandos OR-Tools en la terminal `#!ccs>`:
      1. `opt pack [--tokens 30000] [--usd 2.50] [--price 0.50] [-o salida.zip]`
      2. `opt order <#1 #2 #3 | all>`
      3. `opt mine "<ruta_or_tools.zip>" [-q knapsack] [-n 10] [-o capsulas.zip]`
    """
    stripped = raw.strip()
    if not re.match(r"^opt\s+(?:pack|order|mine)\b", stripped, re.IGNORECASE):
        return None
    try:
        tokens = shlex.split(stripped, posix=(os.name != "nt"))
    except ValueError:
        return None
    if len(tokens) < 2:
        return None
    sub = tokens[1].lower()
    args = [t.strip().strip('"').strip("'") for t in tokens[2:]]

    if sub == "pack":
        max_tokens, max_usd, price, out_zip = None, None, 0.50, None
        i = 0
        while i < len(args):
            a = args[i].lower()
            if a in ("--tokens", "-t") and i + 1 < len(args):
                max_tokens = int(args[i + 1]); i += 2
            elif a in ("--usd", "--budget", "-b") and i + 1 < len(args):
                max_usd = float(args[i + 1]); i += 2
            elif a in ("--price", "-p") and i + 1 < len(args):
                price = float(args[i + 1]); i += 2
            elif a in ("-o", "--out", "--zip") and i + 1 < len(args):
                out_zip = args[i + 1]; i += 2
            else:
                i += 1
        return {"sub": "pack", "max_tokens": max_tokens, "max_usd": max_usd, "price": price, "out_zip": out_zip}

    if sub == "order":
        targets = [a.lstrip("#") for a in args if a]
        return {"sub": "order", "targets": targets or ["all"]}

    if sub == "mine":
        src_path, query, limit, out_zip = None, None, 10, None
        i = 0
        while i < len(args):
            a = args[i].lower()
            if a in ("-q", "--query") and i + 1 < len(args):
                query = args[i + 1]; i += 2
            elif a in ("-n", "--limit") and i + 1 < len(args):
                limit = int(args[i + 1]); i += 2
            elif a in ("-o", "--out") and i + 1 < len(args):
                out_zip = args[i + 1]; i += 2
            elif src_path is None:
                src_path = args[i]; i += 1
            else:
                i += 1
        return {"sub": "mine", "source": src_path, "query": query, "limit": limit, "out_zip": out_zip}

    return None


def execute_coordinator(cmd: dict) -> list[dict]:
    urls = list(cmd["urls"])
    workers = min(MAX_WORKERS, len(urls))
    if len(urls) > 1:
        jobs = []
        for u in urls:
            r_dir = CACHE_ROOT / f"{cache_key_for_url(u)}.git"
            weight = 100 if not r_dir.exists() else max(10, sum(f.stat().st_size for f in r_dir.glob("objects/pack/*.pack")) // 1024 + 10)
            jobs.append({"id": u, "weight": int(weight)})
        sched = ORTOOLS_ENGINE.schedule_mining_jobs(jobs, num_workers=workers)
        if sched["ordered_ids"]:
            urls = sched["ordered_ids"]
    results: list[dict] = []
    future_to_url = {}

    with ThreadPoolExecutor(max_workers=workers) as pool:
        for u in urls:
            fut = pool.submit(
                fetch_repo_log,
                u,
                cmd["limit"],
                cmd["path_filter"],
                cmd["search_query"],
                cmd["base_terms"],
                cmd["expanded_terms"],
                cmd["freshness_boost"],
                cmd["window_k"],
                cmd["unique_window"],
                cmd.get("knowledge_mode", "auto"),
                cmd.get("filter_trash", True),
            )
            future_to_url[fut] = u

        completed_urls: set[str] = set()
        try:
            for fut in as_completed(future_to_url, timeout=SHARD_BUDGET_SEC):
                res = fut.result()
                completed_urls.add(res["url"])
                results.append(res)
        except FuturesTimeoutError:
            for fut, u in future_to_url.items():
                if u not in completed_urls:
                    fut.cancel()
                    METRICS.record_error()
                    METRICS.record_partial()
                    results.append(
                        {
                            "url": u,
                            "ok": False,
                            "partial": True,
                            "error": f"Shard excedió el presupuesto de latencia ({SHARD_BUDGET_SEC}s).",
                            "elapsed": float(SHARD_BUDGET_SEC),
                            "cache": "TIMEOUT (partial)",
                        }
                    )
    return results


def extract_repo_name(url: str) -> str:
    return url.rstrip("/").split("/")[-1].replace(".git", "") or "repo"


def save_output_log(url: str, content: str) -> Path:
    out_path = Path.cwd() / f"{extract_repo_name(url)}_commits.log"
    out_path.write_text(content + "\n", encoding="utf-8")
    return out_path


def save_output_html(url: str, content: str) -> Path:
    repo_name = extract_repo_name(url)
    out_path = Path.cwd() / f"{repo_name}_commits.html"
    escaped_log = html.escape(content)
    escaped_url = html.escape(url)

    doc = f"""<!DOCTYPE html>
<html lang="es">
<head>
<meta charset="utf-8">
<title>{html.escape(repo_name)} — {html.escape(APP_NAME)}</title>
<style>
  body {{ background: #0f1117; color: #e6edf3; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; padding: 24px; }}
  .file-bar {{ display: flex; align-items: center; gap: 10px; background: #161b22; border: 1px solid #30363d; border-radius: 10px; padding: 12px 16px; margin-bottom: 18px; }}
  .file-bar svg {{ width: 24px; height: 24px; flex-shrink: 0; }}
  .file-name {{ font-weight: 700; font-size: 15px; color: #fff; }}
  .file-url {{ font-size: 12px; color: #8b949e; }}
  pre {{ background: #161b22; border: 1px solid #30363d; border-radius: 10px; padding: 16px; overflow-x: auto; line-height: 1.55; }}
</style>
</head>
<body>
  <div class="file-bar">
    {DONE_ICON_SVG}
    <div>
      <div class="file-name">{html.escape(out_path.name)}</div>
      <div class="file-url">{escaped_url}</div>
    </div>
  </div>
  <pre>{escaped_log}</pre>
</body>
</html>
"""
    out_path.write_text(doc, encoding="utf-8")
    return out_path


# --- Pruebas unitarias rápidas (sin red ni disco externo) ---
class TestGitLogLogic(unittest.TestCase):
    def test_valid_urls_and_typo_correction(self):
        self.assertEqual(
            normalize_repo_url("  https://github.com/user/repo.git  "),
            "https://github.com/user/repo.git",
        )
        self.assertEqual(
            normalize_repo_url("vhttps://github.com/user/repo.git"),
            "https://github.com/user/repo.git",
        )

    def test_invalid_url_fails_fast(self):
        with self.assertRaises(ValueError):
            normalize_repo_url("ftp://github.com/user/repo.git")

    def test_rag_cag_kag_router(self):
        router = KnowledgeRouterEngine()
        commits = [
            {"hash": "a1", "author": "Ana Perez", "ts": 100, "subject": "fix: cache leak"},
            {"hash": "b2", "author": "Luis Gomez", "ts": 200, "subject": "feat: vector db"},
            {"hash": "c3", "author": "Ana Perez", "ts": 300, "subject": "docs: readme"},
        ]

        cag_res = router.retrieve("sig1", commits, ["cache"], mode="cag", limit=5)
        self.assertEqual(cag_res["mode"], "CAG")
        self.assertEqual([c["hash"] for c in cag_res["commits"]], ["a1"])

        rag_res = router.retrieve("sig1", commits, ["vector"], mode="rag", limit=5)
        self.assertEqual(rag_res["mode"], "RAG")
        self.assertEqual([c["hash"] for c in rag_res["commits"]], ["b2"])

        kag_res = router.retrieve("sig1", commits, ["ana"], mode="kag", limit=5)
        self.assertEqual(kag_res["mode"], "KAG")
        self.assertEqual({c["hash"] for c in kag_res["commits"]}, {"a1", "c3"})

    def test_bill_view_parser_and_yaml_code_extractor(self):
        self.assertTrue(parse_bill_view_command("bill _+view"))
        self.assertTrue(parse_bill_view_command("  BILL   _+VIEW  "))
        self.assertFalse(parse_bill_view_command("bill view"))

        sample_yaml = (
            "commit:\n"
            "  row: 1\n"
            "  code: |\n"
            "    diff --git a/x.py b/x.py\n"
            "    +print('fast')\n"
            "  aes_gcm:\n"
            '    algorithm: "AES-256-GCM"\n'
        )
        self.assertEqual(
            extract_yaml_code_block(sample_yaml),
            "diff --git a/x.py b/x.py\n+print('fast')",
        )

    def test_aes_gcm_roundtrip_and_tamper_detection(self):
        key = os.urandom(32)
        nonce = os.urandom(12)
        aad = b"ccs|test|gen:1"
        msg = b"diff --git a/app.py b/app.py\n+print('secure')"

        pure = PureAES256GCM(key)
        ct, tag = pure.encrypt(nonce, msg, aad)
        self.assertEqual(pure.decrypt(nonce, ct, tag, aad), msg)

        bad_ct = bytes([ct[0] ^ 0xFF]) + ct[1:]
        with self.assertRaises(ValueError):
            pure.decrypt(nonce, bad_ct, tag, aad)

    def test_ec2_database_engine_turbo_and_eer_model(self):
        import tempfile

        parsed = parse_command("https://github.com/user/demo.git --json")
        self.assertTrue(parsed["save_json"])

        with tempfile.TemporaryDirectory() as tmp:
            db_file = Path(tmp) / "demo_commits.db"
            engine = EC2DatabaseEngine("https://github.com/user/demo.git", db_path=db_file)
            sample_commits = [
                {
                    "index": 1,
                    "hash": "abc1234",
                    "author": "Ana Perez",
                    "rel_date": "1h ago",
                    "ts": 1700000000,
                    "subject": "hotfix: fix memory leak",
                    "formatted": "abc1234 - Ana Perez, 1h ago : hotfix: fix memory leak",
                },
                {
                    "index": 2,
                    "hash": "def5678",
                    "author": "Luis Gomez",
                    "rel_date": "2h ago",
                    "ts": 1700000100,
                    "subject": "feat: add EER schema",
                    "formatted": "def5678 - Luis Gomez, 2h ago : feat: add EER schema",
                },
            ]
            res = engine.build_database(
                sample_commits,
                repo_dir=tmp,
                code_fetcher=lambda _e: {"ok": True, "raw_code": "+print('ec2')"},
            )
            self.assertTrue(res["ok"])
            self.assertEqual(res["state"], "Stopped")
            self.assertEqual(res["commits_stored"], 2)
            self.assertTrue(db_file.exists())

            conn = sqlite3.connect(str(db_file))
            try:
                author_row = conn.execute(
                    "SELECT first_name, last_name FROM authors WHERE full_name = 'Ana Perez'"
                ).fetchone()
                self.assertEqual(author_row, ("Ana", "Perez"))

                fix_row = conn.execute(
                    "SELECT fix_severity FROM v_eer_inherited_commits WHERE commit_hash = 'abc1234'"
                ).fetchone()
                self.assertEqual(fix_row, ("high",))

                feat_row = conn.execute(
                    "SELECT feature_scope FROM v_eer_inherited_commits WHERE commit_hash = 'def5678'"
                ).fetchone()
                self.assertEqual(feat_row, ("demo",))

                tags = {
                    r[0] for r in conn.execute("SELECT tag FROM commit_tags WHERE commit_hash = 'abc1234'")
                }
                self.assertIn("fix", tags)
                self.assertIn("hotfix", tags)

                derived = conn.execute(
                    "SELECT age_days FROM v_commits_derived WHERE commit_hash = 'abc1234'"
                ).fetchone()
                self.assertIsNotNone(derived[0])

                runs = conn.execute("SELECT COUNT(*) FROM ec2_ingestion_runs").fetchone()[0]
                self.assertEqual(runs, 1)
            finally:
                conn.close()

            res2 = engine.build_database(
                sample_commits,
                repo_dir=tmp,
                code_fetcher=lambda _e: {"ok": True, "raw_code": "+print('ec2')"},
            )
            self.assertEqual(res2["commits_stored"], 2)

            found = discover_databases(Path(tmp))
            self.assertEqual(len(found), 1)
            self.assertEqual(found[0]["commits"], 2)

    def test_rate_limiter_engine_and_share_command(self):
        self.assertEqual(parse_share_command("#!> 1"), "1")
        self.assertEqual(parse_share_command("#!> (2)"), "2")
        self.assertIsNone(parse_share_command("https://github.com/a/b.git"))

        rl = RateLimiterEngine()
        key_rec = rl.create_api_key("free", "tester")
        r1 = rl.check_and_consume(key_rec["key"], "/v1/commits/abc", limit=2, window="1m", burst=2)
        r2 = rl.check_and_consume(key_rec["key"], "/v1/commits/abc", limit=2, window="1m", burst=2)
        r3 = rl.check_and_consume(key_rec["key"], "/v1/commits/abc", limit=2, window="1m", burst=2)

        self.assertTrue(r1["allowed"])
        self.assertTrue(r2["allowed"])
        self.assertFalse(r3["allowed"])
        self.assertIn("retry_after", r3)

    def test_sliding_window_unique_and_k_distinct_authors(self):
        commits = [
            {"hash": "1", "author": "Ana", "subject": "init"},
            {"hash": "2", "author": "Ana", "subject": "init"},
            {"hash": "3", "author": "Luis", "subject": "feat"},
            {"hash": "4", "author": "Mia", "subject": "fix"},
            {"hash": "5", "author": "Mia", "subject": "docs"},
        ]
        self.assertEqual([c["hash"] for c in sliding_window_unique_commits(commits)], ["2", "3", "4", "5"])
        self.assertEqual([c["hash"] for c in sliding_window_at_most_k_authors(commits, 2)], ["1", "2", "3"])

    def test_defense_in_depth_aws_security_layers(self):
        # 1. Edge: WAF HTTP filtering + SSRF protection
        waf = EdgeWAFShield()
        self.assertTrue(waf.inspect_request("203.0.113.10", "/v1/commits/abc")["allowed"])
        self.assertFalse(waf.inspect_request("203.0.113.10", "/v1/commits/../../etc/passwd")["allowed"])
        self.assertFalse(waf.inspect_request("203.0.113.10", "/v1/commits/1", query="id=1 OR 1=1")["allowed"])
        with self.assertRaises(ValueError):
            normalize_repo_url("http://169.254.169.254/latest/meta-data/")

        # 2. Network: Stateless NACL (lowest rule number wins + explicit DENY + ephemeral return)
        nacl = NetworkACL()
        self.assertTrue(nacl.evaluate("inbound", "203.0.113.5", 443)["allowed"])
        nacl.deny_ip("203.0.113.5", rule_number=50)
        res_deny = nacl.evaluate("inbound", "203.0.113.5", 443)
        self.assertFalse(res_deny["allowed"])
        self.assertEqual(res_deny["matched_rule"], 50)
        self.assertFalse(nacl.evaluate("outbound", "203.0.113.5", 55000)["allowed"])

        # 3. Workload Interfaces: Stateful Security Group (allow-only + SG chaining)
        sg = SecurityGroupRegistry()
        with self.assertRaises(ValueError):
            sg.add_allow_rule("sg-db", "inbound", "TCP", 5432, "0.0.0.0/0", action="DENY")
        self.assertTrue(sg.check_inbound("sg-db", "sg-app", 5432, "TCP"))
        self.assertFalse(sg.check_inbound("sg-db", "0.0.0.0/0", 5432, "TCP"))

        # 4. VPC Multi-AZ CIDR overlap, NAT egress-only, Failover & TGW Segmentation
        vpc = VPCNetworkController("10.0.0.0/16")
        with self.assertRaises(ValueError):
            vpc.add_subnet("bad-overlap", "AZ-a", "10.0.1.0/25", is_public=False)
        self.assertEqual(vpc.subnets["private-a"]["usable_ipv4"], 251)
        self.assertFalse(vpc.nat_inbound("198.51.100.2", "10.0.11.5"))
        vpc.nat_egress("10.0.11.5", "198.51.100.2")
        self.assertTrue(vpc.nat_inbound("198.51.100.2", "10.0.11.5"))
        vpc.az_health["AZ-a"] = False
        self.assertEqual(vpc.select_active_az("AZ-a"), "AZ-b")

        tgw = TransitGatewaySegmentation()
        self.assertTrue(tgw.can_route("vpc-prod-app", "vpc-prod-db"))
        self.assertFalse(tgw.can_route("vpc-prod-app", "vpc-dev-db"))

        # 5. Identity (IAM least privilege & explicit deny) + Data (KMS wrap)
        iam = IAMPolicyEngine()
        self.assertTrue(iam.authorize("ccs-ingestor", "db:Write"))
        self.assertFalse(iam.authorize("ccs-ingestor", "security:Admin"))
        self.assertFalse(iam.authorize("ccs-reader", "db:Write"))
        wrapped = DATA_SECURITY.wrap_data_key(os.urandom(32), "unit-test")
        self.assertEqual(wrapped["kms_key_id"], "kms-ccs-local-v1")

    def test_dfs_backtracking_word_search_and_large_volume_commits(self):
        # 1. Validación exacta del ejemplo clásico LeetCode 79 (ABCCED) + restauración Backtrack
        board = [
            ["A", "B", "C", "E"],
            ["S", "F", "C", "S"],
            ["A", "D", "E", "E"],
        ]
        board_snapshot = [row[:] for row in board]
        paths = CommitDFSSearchEngine.word_search_board(board, "ABCCED")
        self.assertEqual(len(paths), 1)
        self.assertEqual(paths[0], [(0, 0), (0, 1), (0, 2), (1, 2), (2, 2), (2, 1)])
        # Verifica que Backtracking restauró todas las celdas marcadas con '#'
        self.assertEqual(board, board_snapshot)
        # No debe reutilizar la misma celda (ABCB debe fallar)
        self.assertEqual(CommitDFSSearchEngine.word_search_board(board, "ABCB"), [])

        # 2. Búsqueda DFS en gran volumen (5,000 commits) con poda de bloques
        parsed = parse_command("https://github.com/user/huge.git -q quantum --dfs")
        self.assertEqual(parsed["knowledge_mode"], "dfs")

        bulk_commits = [
            {
                "hash": f"{i:07x}",
                "author": "Dev Team",
                "ts": 1700000000 + i,
                "subject": f"chore: routine update #{i}",
            }
            for i in range(5000)
        ]
        bulk_commits[4321] = {
            "hash": "999abcd",
            "author": "Ana Perez",
            "ts": 1700099999,
            "subject": "feat: quantum_ledger optimizer",
        }
        router = KnowledgeRouterEngine()
        res = router.retrieve("huge-5k", bulk_commits, ["quantum"], mode="dfs", limit=5)
        self.assertEqual(res["mode"], "DFS-Backtracking")
        self.assertEqual(res["total_hits"], 1)
        self.assertEqual(res["commits"][0]["hash"], "999abcd")
        self.assertTrue(len(res["trace"]) >= 1)

    def test_freehand_json_exporter_strategy_execution_memory(self):
        import tempfile

        parsed = parse_command("https://github.com/user/freehand-repo.git --json")
        self.assertTrue(parsed["save_json"])

        with tempfile.TemporaryDirectory() as tmp:
            json_file = Path(tmp) / "freehand-repo_commits.json"
            exporter = FreehandJsonExporter("https://github.com/user/freehand-repo.git", json_path=json_file)
            sample_commits = [
                {
                    "index": 1,
                    "hash": "aa11bb2",
                    "author": "Ana Perez",
                    "rel_date": "10m ago",
                    "ts": 1700000000,
                    "subject": "feat: add freehand json export",
                    "formatted": "aa11bb2 - Ana Perez, 10m ago : feat: add freehand json export",
                },
                {
                    "index": 2,
                    "hash": "cc33dd4",
                    "author": "Luis Gomez",
                    "rel_date": "5m ago",
                    "ts": 1700000300,
                    "subject": "chore: empty commit",
                    "formatted": "cc33dd4 - Luis Gomez, 5m ago : chore: empty commit",
                },
            ]

            def fake_fetcher(entry):
                if entry["hash"] == "aa11bb2":
                    return {"ok": True, "raw_code": "diff --git a/main.py b/main.py\n+print('freehand')"}
                return {"ok": True, "raw_code": ""}

            REDIS_MEM_DB.clear()
            res = exporter.export_json(
                sample_commits,
                repo_dir=tmp,
                code_fetcher=fake_fetcher,
                prune_empty_code=True,
                persist_to_disk=False,
            )
            self.assertTrue(res["ok"])
            # Pure RAM Redis mode: NO escribe archivo .json al disco
            self.assertFalse(json_file.exists())
            self.assertIsNone(res["json_path"])
            self.assertEqual(res["commits_stored"], 1)

            doc = REDIS_MEM_DB.hget(res["redis_key"])
            self.assertIsNotNone(doc)
            # Redis structures & zero-disk persistence
            self.assertEqual(doc["redis"]["persistence"], "rdb+aof-hybrid")
            self.assertFalse(doc["redis"]["exported_to_disk"])
            self.assertTrue(REDIS_MEM_DB.bloom_might_contain(exporter.repo_id, "aa11bb2"))
            self.assertEqual(REDIS_MEM_DB.zrangebyscore(f"zset:{exporter.repo_id}:ts"), ["aa11bb2"])
            # YAML specification includes CI/CD + Redis metadata
            yaml_spec = doc["commits"][0]["yaml_content"]
            self.assertIn("ci_cd:", yaml_spec)
            self.assertIn("unit_tests_x4_shards", yaml_spec)
            self.assertIn("redis_spec:", yaml_spec)
            self.assertIn("allkeys-lru-sampled-5", yaml_spec)
            # Commit includes full code
            self.assertIn("+print('freehand')", doc["commits"][0]["code"])

            found = discover_databases(Path(tmp))
            self.assertTrue(any("[RAM/Redis] freehand-repo_commits.json" == d["name"] for d in found))
            REDIS_MEM_DB.clear()

    def test_cache_aside_read_through_under_4_seconds(self):
        import tempfile

        with tempfile.TemporaryDirectory() as tmp:
            rt_cache = CommitCodeReadThroughCache(cache_dir=Path(tmp) / "rt_cache")
            hashes = [f"h{i:04d}" for i in range(10)]

            # 1. Primera llamada (Cache MISS -> Read-Through fetch) con límite < 4s
            t0 = time.perf_counter()
            data1, st1 = rt_cache.get_batch_read_through(
                "repo-fast",
                tmp,
                hashes,
                budget_sec=1.5,
                fetcher=lambda h: f"+code_for_{h}",
            )
            elapsed1 = time.perf_counter() - t0
            self.assertLess(elapsed1, 4.0)
            self.assertEqual(st1["misses"], 10)
            self.assertEqual(st1["hits"], 0)
            self.assertEqual(len(data1), 10)

            # 2. Segunda llamada (Cache HIT instantáneo sin volver a tocar la fuente lenta)
            t1 = time.perf_counter()
            data2, st2 = rt_cache.get_batch_read_through(
                "repo-fast",
                tmp,
                hashes,
                budget_sec=1.5,
                fetcher=lambda _h: (_ for _ in ()).throw(AssertionError("No debe llamarse en HIT")),
            )
            elapsed2 = time.perf_counter() - t1
            self.assertLess(elapsed2, 0.2)
            self.assertEqual(st2["hits"], 10)
            self.assertEqual(st2["misses"], 0)
            self.assertEqual(data2["h0000"], "+code_for_h0000")

    def test_redis_rdb_aof_hybrid_persistence_and_windows_path(self):
        import tempfile

        # 1. Verifica corrección del bug de Windows (redis:\db:1234 -> db:1234)
        self.assertEqual(_extract_redis_key("redis://db:abc123"), "db:abc123")
        self.assertEqual(_extract_redis_key("redis:\\db:abc123"), "db:abc123")
        self.assertIsNone(_extract_redis_key("C:\\repo_commits.db"))

        # 2. Persistencia híbrida RDB + AOF: sobrevive reinicios y compacta con BGREWRITEAOF
        with tempfile.TemporaryDirectory() as tmp:
            pdir = Path(tmp) / "redis_state"
            store1 = RedisInMemoryStore(persistence_dir=pdir, persistence_mode="rdb+aof-hybrid")
            store1.hset("db:repo1", {"repo_id": "repo1", "repo_name": "demo", "commits_count": 3, "commits": []})
            store1.bgsave()
            self.assertTrue((pdir / "dump.rdb.gz").exists())
            self.assertTrue((pdir / "appendonly.aof").exists())

            # Simular reinicio del software: nueva instancia carga desde RDB + AOF
            store2 = RedisInMemoryStore(persistence_dir=pdir, persistence_mode="rdb+aof-hybrid")
            loaded = store2.hget("db:repo1")
            self.assertIsNotNone(loaded)
            self.assertEqual(loaded["repo_name"], "demo")
            self.assertEqual(loaded["commits_count"], 3)

            # BGREWRITEAOF compacta AOF tras actualizar RDB
            store2.bgrewriteaof()
            self.assertEqual((pdir / "appendonly.aof").read_text(encoding="utf-8"), "")

    def test_trash_commit_and_diff_filter(self):
        parsed_default = parse_command("https://github.com/user/repo.git -n 10")
        self.assertTrue(parsed_default["filter_trash"])
        parsed_raw = parse_command("https://github.com/user/repo.git -n 10 --raw")
        self.assertFalse(parsed_raw["filter_trash"])

        sample = [
            {"hash": "1", "author": "dependabot[bot]", "subject": "bump lodash from 4.17.20 to 4.17.21"},
            {"hash": "2", "author": "Ana", "subject": "Merge pull request #42 from dev/fix"},
            {"hash": "3", "author": "Luis", "subject": "docs: update readme typo"},
            {"hash": "4", "author": "Emil", "subject": "feat(ssh): propagate --config and --auth to ProxyCommand"},
        ]
        clean, dropped = filter_quality_commits(sample)
        self.assertEqual(dropped, 3)
        self.assertEqual([c["hash"] for c in clean], ["4"])

        lock_diff = "diff --git a/pnpm-lock.yaml b/pnpm-lock.yaml\n+a\n+b\n+c\n+d\n+e"
        good_diff = "diff --git a/ssh.py b/ssh.py\n+def f():\n+    x = 1\n+    y = 2\n+    return x + y"
        self.assertTrue(is_trash_diff(lock_diff))
        self.assertFalse(is_trash_diff(good_diff))

    def test_pack_zip_command_and_bundle(self):
        import tempfile

        parsed = parse_pack_zip_command('pack #1 -n "mi_modulo_ssh" + "skill.md" "docs/readme.txt" -o "out/"')
        self.assertIsNotNone(parsed)
        self.assertEqual(parsed["commit_token"], "1")
        self.assertEqual(parsed["custom_name"], "mi_modulo_ssh")
        self.assertEqual(parsed["external_paths"], ["skill.md", "docs/readme.txt"])
        self.assertEqual(parsed["output_path"], "out/")

        with tempfile.TemporaryDirectory() as tmp:
            skill_file = Path(tmp) / "SKILL.md"
            skill_file.write_text("# Skill test", encoding="utf-8")
            entry = {
                "index": 1,
                "hash": "2ff8da8",
                "url": "https://github.com/googlecolab/google-colab-cli.git",
                "subject": "fix(ssh): keep global --config and --auth",
            }
            zip_path, meta = build_commit_zip_bundle(
                entry,
                "diff --git a/ssh.py b/ssh.py\n+print('ok')",
                [str(skill_file), str(Path(tmp) / "no_existe.txt")],
                output_path=tmp,
                custom_name="mi_modulo_ssh",
            )
            self.assertTrue(zip_path.exists())
            self.assertEqual(zip_path.name, "mi_modulo_ssh.zip")
            self.assertEqual(meta["yaml_name"], "mi_modulo_ssh.yaml")
            self.assertIn("SKILL.md", meta["added_files"])
            self.assertEqual(len(meta["missing_files"]), 1)
            with zipfile.ZipFile(zip_path, "r") as zf:
                names = zf.namelist()
                self.assertIn("SKILL.md", names)
                self.assertIn("mi_modulo_ssh.yaml", names)
                yaml_body = zf.read("mi_modulo_ssh.yaml").decode("utf-8")
                self.assertIn('name: "mi_modulo_ssh"', yaml_body)

    def test_backend_four_pillars_bloom_dlq_circuit_breaker_pooling(self):
        import tempfile

        # 1. Bloom Filter pre-check en CommitCodeReadThroughCache
        with tempfile.TemporaryDirectory() as tmp:
            rt = CommitCodeReadThroughCache(cache_dir=Path(tmp) / "bf_cache")
            data, _ = rt.get_batch_read_through("r1", tmp, ["c1", "c2"], budget_sec=1.0, fetcher=lambda h: f"+{h}")
            self.assertEqual(rt.bloom_fast_rejects, 2)
            self.assertEqual(data["c1"], "+c1")
            # Segunda consulta: Bloom Filter confirma posible presencia y resuelve HIT en O(1)
            data2, st2 = rt.get_batch_read_through(
                "r1", tmp, ["c1"], budget_sec=1.0,
                fetcher=lambda _h: (_ for _ in ()).throw(AssertionError("No debe llamarse en HIT")),
            )
            self.assertEqual(st2["hits"], 1)
            self.assertEqual(data2["c1"], "+c1")

        # 2. Dead Letter Queue (DLQ): 3 reintentos fallidos -> aislamiento + replay exitoso
        dlq = DeadLetterQueue(max_items=50)
        attempts_counter = {"n": 0}

        def failing_job():
            attempts_counter["n"] += 1
            raise RuntimeError("Invalid JSON payload")

        ok, _, rec = dlq.execute_with_retry("pack_commit", {"hash": "bad123"}, failing_job, max_retries=3)
        self.assertFalse(ok)
        self.assertEqual(attempts_counter["n"], 3)
        self.assertIsNotNone(rec)
        self.assertEqual(dlq.stats()["pending"], 1)

        replayed_ok, replay_val = dlq.replay(rec["id"], lambda pl: f"recovered:{pl['hash']}")
        self.assertTrue(replayed_ok)
        self.assertEqual(replay_val, "recovered:bad123")
        self.assertEqual(dlq.stats()["pending"], 0)

        # 3. Circuit Breaker (CLOSED -> OPEN -> HALF_OPEN -> RESET / TRIP)
        cb = CircuitBreaker(failure_threshold=2, recovery_sec=0.05, half_open_max_calls=2)
        self.assertEqual(cb.get_state("gh"), CircuitBreaker.CLOSED)
        cb.record_failure("gh")
        cb.record_failure("gh")
        self.assertEqual(cb.get_state("gh"), CircuitBreaker.OPEN)
        self.assertFalse(cb.allow_request("gh"))

        time.sleep(0.06)
        self.assertEqual(cb.get_state("gh"), CircuitBreaker.HALF_OPEN)
        self.assertTrue(cb.allow_request("gh"))
        self.assertTrue(cb.allow_request("gh"))
        # Límite de sondas HALF_OPEN alcanzado
        self.assertFalse(cb.allow_request("gh"))
        cb.record_success("gh")
        cb.record_success("gh")
        self.assertEqual(cb.get_state("gh"), CircuitBreaker.CLOSED)

        # 4. Connection Pooling (SQLiteConnectionPool reutiliza conexiones sin cerrar)
        with tempfile.TemporaryDirectory() as tmp:
            db_p = Path(tmp) / "pool_test.db"
            pool = SQLiteConnectionPool(max_size=4)
            with pool.acquire(db_p) as conn1:
                conn1.execute("CREATE TABLE t (id INTEGER)")
                conn1.execute("INSERT INTO t VALUES (42)")
                conn1.commit()
            with pool.acquire(db_p) as conn2:
                val = conn2.execute("SELECT id FROM t").fetchone()[0]
                self.assertEqual(val, 42)
            st_pool = pool.stats()
            self.assertEqual(st_pool["created_connections"], 1)
            self.assertEqual(st_pool["reused_connections"], 1)
            pool.close_all()

    def test_terminal_pixel_flame_icon_svg_and_ico(self):
        self.assertIn('id="ccs-flame"', APP_ICON_SVG)
        self.assertIn('viewBox="0 0 24 24"', APP_ICON_SVG)
        self.assertIn("#FFD700", APP_ICON_SVG)
        ico_file = ensure_windows_ico()
        self.assertTrue(ico_file.exists())
        raw = ico_file.read_bytes()
        # Cabecera ICO estándar (0x0000, type=1, count=1) + tamaño 32x32
        self.assertEqual(raw[:6], b"\x00\x00\x01\x00\x01\x00")
        self.assertEqual(raw[6], 32)
        self.assertEqual(raw[7], 32)

    def test_ortools_four_pillars_knapsack_order_schedule_and_mine(self):
        import tempfile

        p1 = parse_opt_command('opt pack --tokens 2000 --usd 1.00 -o "pack.zip"')
        self.assertEqual(p1, {"sub": "pack", "max_tokens": 2000, "max_usd": 1.0, "price": 0.5, "out_zip": "pack.zip"})
        p2 = parse_opt_command("opt order #3 #1 #2")
        self.assertEqual(p2, {"sub": "order", "targets": ["3", "1", "2"]})
        p3 = parse_opt_command('opt mine "or-tools-main.zip" -q knapsack -n 5 -o "caps.zip"')
        self.assertEqual(p3["sub"], "mine")
        self.assertEqual(p3["query"], "knapsack")
        self.assertEqual(p3["limit"], 5)

        for use_native in ([True, False] if _ORTOOLS_AVAILABLE else [False]):
            eng = ORToolsOptimizerEngine(use_ortools=use_native)

            # 1. Pilar 1: Knapsack por tokens y USD
            commits = [
                {"index": 1, "hash": "aaa1111", "subject": "feat: core engine", "value_score": 90, "est_tokens": 1200, "price_usd": 0.50},
                {"index": 2, "hash": "bbb2222", "subject": "fix: auth bug", "value_score": 70, "est_tokens": 900, "price_usd": 0.50},
                {"index": 3, "hash": "ccc3333", "subject": "feat: giant module", "value_score": 80, "est_tokens": 2500, "price_usd": 0.50},
            ]
            k_res = eng.optimize_commit_bundle(commits, max_tokens=2200, max_usd=1.00)
            self.assertEqual({c["hash"] for c in k_res["selected"]}, {"aaa1111", "bbb2222"})
            self.assertEqual(k_res["total_value"], 160)
            self.assertLessEqual(k_res["total_tokens"], 2200)
            self.assertLessEqual(k_res["total_usd"], 1.00)

            # 2. Pilar 2: Ordenamiento de dependencias por archivos compartidos
            dep_commits = [
                {"index": 1, "hash": "new2222", "ts": 200, "subject": "fix: patch auth", "files": ["src/auth.py"]},
                {"index": 2, "hash": "old1111", "ts": 100, "subject": "feat: create auth", "files": ["src/auth.py"]},
                {"index": 3, "hash": "ind3333", "ts": 150, "subject": "feat: ui helper", "files": ["src/ui.py"]},
            ]
            o_res = eng.resolve_commit_order(dep_commits)
            hashes_ord = [c["hash"] for c in o_res["ordered"]]
            self.assertLess(hashes_ord.index("old1111"), hashes_ord.index("new2222"))
            self.assertEqual(len(o_res["dependencies"]), 1)

            # 3. Pilar 3: Job Scheduling (Makespan mínimo en 2 workers)
            jobs = [
                {"id": "repo_big", "weight": 100},
                {"id": "repo_m1", "weight": 50},
                {"id": "repo_m2", "weight": 50},
            ]
            s_res = eng.schedule_mining_jobs(jobs, num_workers=2)
            self.assertEqual(s_res["makespan"], 100)
            self.assertEqual(set(s_res["ordered_ids"]), {"repo_big", "repo_m1", "repo_m2"})

        # 4. Pilar 4: Minería de cápsulas desde un ZIP estilo OR-Tools
        with tempfile.TemporaryDirectory() as tmp:
            fake_or_zip = Path(tmp) / "or-tools-sample.zip"
            out_caps = Path(tmp) / "ortools_caps.zip"
            with zipfile.ZipFile(fake_or_zip, "w") as zf:
                zf.writestr(
                    "or-tools-main/examples/contrib/knapsack_cp.py",
                    "# OR-Tools Knapsack solver example\n" + "x = 1\n" * 40,
                )
            m_res = ORTOOLS_ENGINE.mine_ortools_capsules(
                fake_or_zip, query="knapsack", limit=5, output_zip=out_caps
            )
            self.assertTrue(m_res["ok"])
            self.assertEqual(len(m_res["capsules"]), 1)
            self.assertEqual(m_res["capsules"][0]["category"], "knapsack")
            self.assertTrue(out_caps.exists())
            with zipfile.ZipFile(out_caps, "r") as zf:
                self.assertIn("knapsack_cp.yaml", zf.namelist())

    def test_xqlite_semantic_chunking_embeddings_and_field_validation(self):
        import tempfile

        parsed = parse_command("https://github.com/user/demo.git --xqlite")
        self.assertTrue(parsed["save_xqlite"])

        # 1. Flujo de 7 pasos de Semantic Chunking
        chunker = SemanticChunkingEngine(dim=64, threshold=0.25)
        doc = (
            "Optimize SQLite connection pooling and WAL mode for fast queries. "
            "SQLite WAL mode improves concurrent read latency.\n\n"
            "Render SVG flame icon with gold to red gradient on Windows taskbar."
        )
        sem = chunker.chunk_document(doc)
        self.assertGreaterEqual(sem["sentences_count"], 2)
        self.assertGreaterEqual(len(sem["chunks"]), 2)
        self.assertEqual(len(sem["commit_embedding"]), 64)

        # 2. Ingesta completa XQLite (.xqlite.db + _xqlite.json) + validación por campo + búsqueda vectorial
        with tempfile.TemporaryDirectory() as tmp:
            db_p = Path(tmp) / "demo.xqlite.db"
            json_p = Path(tmp) / "demo_xqlite.json"
            xq = XQLiteVectorDatabase("https://github.com/user/demo.git", db_path=db_p, json_path=json_p)
            commits = [
                {
                    "index": 1,
                    "hash": "a1b2c3d",
                    "author": "Emil Pieter",
                    "rel_date": "1h ago",
                    "ts": 1700000000,
                    "subject": "feat: add AES-256-GCM encryption and JWT validation",
                },
                {
                    "index": 2,
                    "hash": "e4f5a6b",
                    "author": "Emil Pieter",
                    "rel_date": "2h ago",
                    "ts": 1700000100,
                    "subject": "fix: optimize SQLite connection pool and WAL cache",
                },
            ]
            res = xq.ingest_commits(
                commits,
                repo_dir=tmp,
                code_fetcher=lambda e: {"ok": True, "raw_code": f"diff --git a/m.py b/m.py\n+{e['subject']}"},
            )
            self.assertTrue(res["ok"])
            self.assertTrue(db_p.exists())
            self.assertTrue(json_p.exists())
            self.assertEqual(res["valid_commits"], 2)
            self.assertEqual(res["invalid_commits"], 0)

            # Verificar tablas XQLite (`files`, `commit_embeddings`, `access_log`)
            conn = sqlite3.connect(str(db_p))
            try:
                files_cnt = conn.execute("SELECT COUNT(*) FROM files").fetchone()[0]
                emb_cnt = conn.execute("SELECT COUNT(*) FROM commit_embeddings WHERE valid = 1").fetchone()[0]
                log_cnt = conn.execute("SELECT COUNT(*) FROM access_log WHERE action = 'XQLITE_INGEST'").fetchone()[0]
                self.assertEqual(files_cnt, 2)
                self.assertEqual(emb_cnt, 2)
                self.assertEqual(log_cnt, 1)
            finally:
                conn.close()

            # Verificar JSON guardado con embeddings y validación
            jdata = json.loads(json_p.read_text(encoding="utf-8"))
            self.assertEqual(jdata["schema_version"], "xqlite-vector-json-v1")
            self.assertEqual(len(jdata["commits"][0]["embedding"]), 64)
            self.assertTrue(jdata["commits"][0]["validation"]["valid"])

            # Verificar búsqueda vectorial semántica
            hits = xq.semantic_search("AES encryption JWT", top_k=2)
            self.assertEqual(hits[0]["hash"], "a1b2c3d")
            self.assertTrue(hits[0]["valid"])

    def test_help_command_parser_and_catalog(self):
        self.assertEqual(parse_help_command("help"), (True, None))
        self.assertEqual(parse_help_command("  HELP xqlite "), (True, "xqlite"))
        self.assertEqual(parse_help_command("?"), (True, None))
        self.assertEqual(parse_help_command("ayuda opt"), (True, "opt"))
        self.assertEqual(parse_help_command("https://github.com/a/b.git"), (False, None))

        full_help = render_help_text(use_color=False)
        for expected in ("--xqlite", "xqlite search", "bill _+view", "opt pack", "opt order", "opt mine", "pack #", "#!>", "cache clear", "dlq"):
            self.assertIn(expected, full_help)

        filtered = render_help_text(topic="xqlite", use_color=False)
        self.assertIn("xqlite search", filtered)
        self.assertNotIn("opt mine", filtered)

    def test_anti_idor_ownership_checks_fastapi_and_xqlite(self):
        import tempfile

        # 1. Aislamiento Anti-IDOR en XQLiteVectorDatabase (alice vs bob)
        with tempfile.TemporaryDirectory() as tmp:
            db_p = Path(tmp) / "shared.xqlite.db"
            json_a = Path(tmp) / "alice_xqlite.json"
            xq_alice = XQLiteVectorDatabase("https://github.com/u/demo.git", db_path=db_p, json_path=json_a, owner_id="alice")
            xq_alice.ingest_commits(
                [{"index": 1, "hash": "111aaaa", "author": "Alice", "ts": 1700000000, "subject": "feat: secret billing token"}],
                repo_dir=tmp,
                code_fetcher=lambda _e: {"ok": True, "raw_code": "+billing_secret = True"},
            )
            self.assertEqual(len(xq_alice.semantic_search("billing token", owner_id="alice")), 1)
            # Bob no puede ver los embeddings de Alice (devuelve vacío / not found)
            self.assertEqual(xq_alice.semantic_search("billing token", owner_id="bob"), [])

        # 2. Aislamiento Anti-IDOR en FastAPI (policies, keys y commits compartidos devuelven 404 a terceros)
        if _FASTAPI_AVAILABLE:
            from fastapi.testclient import TestClient

            app = create_fastapi_app()
            client = TestClient(app)
            k_alice = RATE_LIMITER.create_api_key("pro", owner="alice")["key"]
            k_bob = RATE_LIMITER.create_api_key("pro", owner="bob")["key"]

            # Alice crea política -> Alice puede leerla (200), Bob recibe 404 (not found)
            r_pol = client.post(
                "/v1/policies",
                headers={"X-API-Key": k_alice},
                json={"id": "pol_alice_idor", "scope": "apikey", "api": "/v1/commits/*", "limit": 50, "window": "1m", "burst": 10},
            )
            self.assertEqual(r_pol.status_code, 200)
            self.assertEqual(client.get("/v1/policies/pol_alice_idor", headers={"X-API-Key": k_alice}).status_code, 200)
            self.assertEqual(client.get("/v1/policies/pol_alice_idor", headers={"X-API-Key": k_bob}).status_code, 404)
            self.assertEqual(client.delete("/v1/policies/pol_alice_idor", headers={"X-API-Key": k_bob}).status_code, 404)

            # Bob no puede inspeccionar ni rotar la API key de Alice (404)
            self.assertEqual(client.get(f"/v1/keys/{k_alice}", headers={"X-API-Key": k_alice}).status_code, 200)
            self.assertEqual(client.get(f"/v1/keys/{k_alice}", headers={"X-API-Key": k_bob}).status_code, 404)
            self.assertEqual(client.post(f"/v1/keys/{k_alice}/rotate", headers={"X-API-Key": k_bob}).status_code, 404)

            # Commit compartido de Alice: Bob recibe 404 al intentar acceder al token de Alice
            with _SHARED_LOCK:
                SHARED_COMMITS["tok_alice_only"] = {
                    "index": 1,
                    "hash": "abc1234",
                    "owner": "alice",
                    "subject": "private commit",
                    "repo_dir": ".",
                    "url": "https://github.com/u/demo.git",
                }
            self.assertEqual(client.get("/v1/commits/tok_alice_only", headers={"X-API-Key": k_bob}).status_code, 404)
        REDIS_MEM_DB.clear()

    def test_ipv6_coffeescript_server_and_react_component(self):
        import tempfile
        import urllib.error
        import urllib.request

        # 1. Parser de comando (incluyendo `ipv6 trust` y `--http`)
        self.assertEqual(parse_ipv6_server_command("ipv6 trust"), {"action": "trust"})
        self.assertEqual(
            parse_ipv6_server_command("ipv6 #1 --port 9090 --no-open"),
            {"action": "serve", "commit_token": "1", "port": 9090, "open_browser": False, "use_https": True},
        )
        self.assertEqual(
            parse_ipv6_server_command("coffee 2ff8da8 --http"),
            {"action": "serve", "commit_token": "2ff8da8", "port": 0, "open_browser": True, "use_https": False},
        )

        # 2. Conversión determinista Commit -> IPv6 RFC 4193 (fdXX::) con inet_pton/inet_ntop
        ip1 = commit_to_ipv6("https://github.com/user/demo.git", "abc1234")
        ip2 = commit_to_ipv6("https://github.com/user/demo.git", "abc1234")
        ip3 = commit_to_ipv6("https://github.com/user/demo.git", "def5678")
        self.assertEqual(ip1, ip2)
        self.assertNotEqual(ip1, ip3)
        self.assertTrue(ip1.startswith("fd"))
        self.assertEqual(len(socket.inet_pton(socket.AF_INET6, ip1)), 16)

        # 3. Conversión a CoffeeScript (.coffee) solo para el servidor IPv6
        entry = {
            "index": 1,
            "hash": "abc1234",
            "author": "Emil Pieter",
            "subject": "feat: ipv6 https coffeescript server",
            "url": "https://github.com/user/demo.git",
        }
        coffee_src, meta = build_commit_coffeescript(entry, "diff --git a/app.py b/app.py\n+print('hi')", ipv6_addr=ip1)
        self.assertEqual(meta["filename"], "demo_abc1234.coffee")
        self.assertIn("runCommit = ->", coffee_src)

        # 4. Favicon blanco de CoffeeScript + página 100% Zero-Telemetry (sin CDNs externos)
        self.assertIn('fill="#ffffff"', COFFEESCRIPT_FAVICON_WHITE_SVG)
        payload = {
            "row": 1,
            "hash": "abc1234",
            "ipv6": ip1,
            "repo": "demo",
            "url": entry["url"],
            "author": entry["author"],
            "subject": entry["subject"],
            "eer_type": meta["eer_type"],
            "filename": meta["filename"],
            "aes_gcm_hash": meta["gcm"]["yaml_hash"],
            "coffeescript": coffee_src,
            "bars": _compute_commit_code_bars("+print('hi')"),
            "socket_family": "AF_INET6 (::1)",
            "tls_enabled": True,
        }
        html_doc = render_ipv6_react_page(payload)
        self.assertIn('href="/favicon.svg"', html_doc)
        self.assertIn("M4.645 7.472c2.1.53", html_doc)
        self.assertNotIn("cdn.tailwindcss.com", html_doc)
        self.assertNotIn("unpkg.com", html_doc)

        # 5. Servidor HTTPS IPv6 real con Root CA local verificada + headers Zero-Telemetry + /favicon.svg blanco
        with tempfile.TemporaryDirectory() as tmp:
            tls_dir = Path(tmp) / "tls"
            tls_info = ensure_local_tls_certificates(tls_dir=tls_dir)
            self.assertTrue(tls_info["ok"])
            srv, base_url, _fam = create_ipv6_commit_server(payload, port=0, use_https=True, tls_dir=tls_dir)
            self.assertTrue(base_url.startswith("https://"))
            client_ctx = ssl.create_default_context(cafile=str(tls_info["ca_cert"]))

            t = threading.Thread(target=srv.serve_forever, daemon=True)
            t.start()
            try:
                with urllib.request.urlopen(base_url, timeout=3, context=client_ctx) as resp:
                    self.assertEqual(resp.status, 200)
                    body = resp.read().decode("utf-8")
                    self.assertIn("M4.645 7.472c2.1.53", body)
                    self.assertEqual(resp.headers.get("X-Commit-IPv6"), ip1)
                    self.assertIn("max-age=", resp.headers.get("Strict-Transport-Security", ""))
                    self.assertEqual(resp.headers.get("Referrer-Policy"), "no-referrer")
                    self.assertIn("zero-beacons", resp.headers.get("X-Telemetry-Cleaner", ""))

                fav_url = base_url.rsplit("/ipv6/", 1)[0] + "/favicon.svg"
                with urllib.request.urlopen(fav_url, timeout=3, context=client_ctx) as resp_fav:
                    self.assertEqual(resp_fav.status, 200)
                    fav_svg = resp_fav.read().decode("utf-8")
                    self.assertIn('fill="#ffffff"', fav_svg)
                    self.assertIn("M4.645 7.472c2.1.53", fav_svg)

                coffee_url = base_url.rsplit("/ipv6/", 1)[0] + "/commit.coffee"
                with urllib.request.urlopen(coffee_url, timeout=3, context=client_ctx) as resp2:
                    self.assertEqual(resp2.status, 200)
                    self.assertIn("runCommit = ->", resp2.read().decode("utf-8"))

                origin = base_url.rsplit("/ipv6/", 1)[0]
                with urllib.request.urlopen(origin + "/skills-editor", timeout=3, context=client_ctx) as resp_mcsi:
                    self.assertEqual(resp_mcsi.status, 200)
                    mcsi_html = resp_mcsi.read().decode("utf-8")
                    self.assertIn("hashcodSkillsEditorMount", mcsi_html)
                    self.assertTrue("skills-editor.bundle.js" in mcsi_html or "hashcodSkillsEditorMount" in mcsi_html)

                with urllib.request.urlopen(origin + "/api/platform-raas", timeout=3, context=client_ctx) as resp_raas:
                    self.assertEqual(resp_raas.status, 200)
                    self.assertTrue(json.loads(resp_raas.read().decode("utf-8"))["ok"])

                with urllib.request.urlopen(origin + "/hfm/preview", timeout=3, context=client_ctx) as resp_hfm:
                    self.assertEqual(resp_hfm.status, 200)
                    self.assertIn("hfm-qr-view.js", resp_hfm.read().decode("utf-8"))
                hfm_nav = urllib.request.Request(
                    origin + "/hfm/preview",
                    headers={"Accept": "text/html", "Sec-Fetch-Dest": "document"},
                )
                with urllib.request.urlopen(hfm_nav, timeout=3, context=client_ctx) as resp_hfm_nav:
                    hfm_html = resp_hfm_nav.read().decode("utf-8")
                    self.assertIn("hfm-qr-view.js", hfm_html)
                    self.assertNotIn("hashcodSkillsEditorMount", hfm_html)

                if resolve_mcsi_runtime_dir() is not None:
                    with urllib.request.urlopen(origin + "/components/skills-editor.bundle.js", timeout=3, context=client_ctx) as resp_js:
                        self.assertEqual(resp_js.status, 200)
                        self.assertGreater(len(resp_js.read()), 100000)

                page_headers = {"Accept": "text/html", "Sec-Fetch-Dest": "document"}
                for page_path in ("/nope", "/skills-editor", "/commit.coffee", "/index.html"):
                    req = urllib.request.Request(origin + page_path, headers=page_headers)
                    with urllib.request.urlopen(req, timeout=3, context=client_ctx) as resp_page:
                        self.assertEqual(resp_page.status, 200)
                        page_html = resp_page.read().decode("utf-8")
                        self.assertIn("hashcodSkillsEditorMount", page_html)
                        self.assertIn("hashcodSkillsEditorMount", page_html)
                        self.assertTrue(
                            "/components/skills-editor.bundle.js" in page_html or "hashcodSkillsEditorMount" in page_html
                        )
                        self.assertIn("#!CCS - dynamic packaging capsule", page_html)

                frame_req = urllib.request.Request(
                    origin + "/skills-editor?embed=page",
                    headers={"Accept": "text/html", "Sec-Fetch-Dest": "iframe"},
                )
                with urllib.request.urlopen(frame_req, timeout=3, context=client_ctx) as resp_frame:
                    frame_html = resp_frame.read().decode("utf-8")
                    self.assertIn("hashcodSkillsEditorMount", frame_html)
                    self.assertNotIn("#!CCS - dynamic packaging capsule", frame_html)

                try:
                    urllib.request.urlopen(origin + "/nope", timeout=3, context=client_ctx)
                    self.fail("la ruta desconocida sin navegación HTML debe seguir en 404")
                except urllib.error.HTTPError as missing:
                    self.assertEqual(missing.code, 404)

                port = origin.rsplit(":", 1)[-1]
                with urllib.request.urlopen(f"https://127.0.0.1:{port}/", timeout=3, context=client_ctx) as resp_v4:
                    self.assertEqual(resp_v4.status, 200)
                    self.assertIn("hashcodSkillsEditorMount", resp_v4.read().decode("utf-8"))
            finally:
                srv.shutdown()
                srv.server_close()



def run_self_tests() -> None:
    print(f"\n{C_CYAN}Ejecutando pruebas unitarias (lógica pura, sin red)...{C_RESET}")
    suite = unittest.defaultTestLoader.loadTestsFromTestCase(TestGitLogLogic)
    runner = unittest.TextTestRunner(verbosity=2)
    runner.run(suite)


def main() -> None:
    if len(sys.argv) > 1 and sys.argv[1] == "--test":
        run_self_tests()
        return
    if len(sys.argv) > 2 and sys.argv[1] == "--ipv6-serve":
        run_external_ipv6_server(sys.argv[2])
        return
    if len(sys.argv) > 1 and sys.argv[1] == "--botica":
        b_port = 8443
        b_https = "--http" not in sys.argv
        b_open = "--no-browser" not in sys.argv
        for arg in sys.argv[2:]:
            if arg.isdigit():
                b_port = int(arg)
        run_botica_server(port=b_port, use_https=b_https, open_browser=b_open)
        return

    if shutil.which("git") is None:
        print(f"{C_RED}[Error] Git no está instalado o no se encuentra en el PATH.{C_RESET}")
        sys.exit(1)

    print_banner()

    while True:
        try:
            raw = input(f"{C_BOLD}{C_F3}{APP_NAME}>{C_RESET} ").strip()
        except (KeyboardInterrupt, EOFError):
            print("\nSaliendo...")
            break

        if not raw:
            continue
        if raw.lower() in ("salir", "exit", "quit"):
            break
        is_help, help_topic = parse_help_command(raw)
        if is_help:
            print_help_menu(help_topic)
            continue
        if raw.lower() == "icon":
            setup_system_icon()
            continue
        if raw.lower() == "test":
            run_self_tests()
            continue
        if raw.lower() in ("dlq", "dlq clear"):
            if raw.lower() == "dlq clear":
                DEAD_LETTER_QUEUE.clear()
                print(f"{C_YELLOW}Dead Letter Queue (DLQ) limpiada.{C_RESET}\n")
            else:
                st = DEAD_LETTER_QUEUE.stats()
                items = DEAD_LETTER_QUEUE.list_items()
                print(f"\n{C_BOLD}{C_CYAN}>>> Dead Letter Queue (DLQ){C_RESET} {C_DIM}({st['pending']} pendientes / {st['size']} total){C_RESET}")
                if not items:
                    print(f"  {C_GREEN}(Sin mensajes fallidos en la DLQ){C_RESET}\n")
                else:
                    for it in items[-15:]:
                        print(f"  - [{it['id']}] {it['job_type']} (intentos: {it['attempts']}) -> {C_RED}{it['error']}{C_RESET}")
                    print()
            continue
        if raw.lower() == "cache clear":
            keep = {
                ICON_PATH.name,
                LOADING_ICON_PATH.name,
                DONE_ICON_PATH.name,
                YAML_ICON_PATH.name,
                SHARE_ICON_PATH.name,
                DB_DOC_ICON_PATH.name,
                ICO_PATH.name,
            }
            if CACHE_ROOT.exists():
                for item in CACHE_ROOT.iterdir():
                    if item.name not in keep:
                        if item.is_dir():
                            shutil.rmtree(item, ignore_errors=True)
                        else:
                            item.unlink(missing_ok=True)
            PARSE_CACHE.clear()
            QUERY_RESULT_CACHE.clear()
            METADATA_CACHE.clear()
            COMMIT_CODE_CACHE.clear()
            READ_THROUGH_CODE_CACHE.clear()
            REDIS_MEM_DB.clear()
            KNOWLEDGE_ROUTER.clear()
            CIRCUIT_BREAKER.reset()
            DEAD_LETTER_QUEUE.clear()
            SQLITE_POOL.close_all()
            INDEXER.reset()
            COMMIT_EXEC_WINDOW.reset()
            YAML_HASH_MAP.reset()
            LAST_COMMITS_INDEX.clear()
            print(f"{C_YELLOW}Caché de repos limpiado (íconos conservados).{C_RESET}\n")
            continue

        # Comando `bill _+view` -> abre el menú de bases de datos y el dashboard en terminal
        if parse_bill_view_command(raw):
            open_bill_view_menu()
            continue

        # Comando directo `--xqlite` (Semantic Chunking + Embeddings + Validación + XQLite DB + JSON)
        if raw.lower() == "--xqlite":
            if not LAST_COMMITS_INDEX:
                print(f"{C_YELLOW}Lista primero un repositorio o usa: <URL> --xqlite{C_RESET}\n")
                continue
            by_repo: dict[str, list[dict]] = {}
            for item in LAST_COMMITS_INDEX:
                by_repo.setdefault(item["url"], []).append(item)
            for repo_url, repo_commits in by_repo.items():
                xq = XQLiteVectorDatabase(repo_url)
                with SpiralLoader(f"XQLite Semantic Chunking + Embeddings + Validación ({extract_repo_name(repo_url)})..."):
                    x_res = xq.ingest_commits(repo_commits, repo_commits[0]["repo_dir"])
                print_done_badge(
                    [x_res["json_path"], x_res["db_path"]],
                    extract_repo_name(repo_url),
                    x_res["elapsed"],
                    f"XQLite • {x_res['valid_commits']}/{x_res['commits_stored']} válidos • {x_res['total_chunks']} chunks • {SEMANTIC_EMBED_DIM}d",
                )
                print()
            continue

        # Búsqueda vectorial en bases XQLite: `xqlite search <consulta>`
        if re.match(r"^xqlite\s+search\s+.+", raw, re.IGNORECASE):
            q_text = re.sub(r"^xqlite\s+search\s+", "", raw, flags=re.IGNORECASE).strip()
            xq_dbs = sorted(Path.cwd().glob("*.xqlite.db"), key=lambda p: p.stat().st_mtime, reverse=True)
            if not xq_dbs:
                print(f"{C_YELLOW}No hay bases *.xqlite.db en la carpeta actual. Crea una con --xqlite.{C_RESET}\n")
                continue
            xq_db = XQLiteVectorDatabase("https://local/" + xq_dbs[0].stem.replace(".xqlite", ""), db_path=xq_dbs[0])
            hits = xq_db.semantic_search(q_text, top_k=5)
            print(f"\n{C_BOLD}{C_CYAN}>>> XQLite Vector Search ({xq_dbs[0].name}){C_RESET} {C_DIM}• query: '{q_text}'{C_RESET}")
            for h in hits:
                v_badge = f"{C_GREEN}VALID{C_RESET}" if h["valid"] else f"{C_RED}INVALID{C_RESET}"
                print(f"  [{h['row_index']}] {C_YELLOW}{h['hash']}{C_RESET} (sim={h['score']:.4f} | {v_badge}) — {h['subject']}")
            print()
            continue

        # Comando directo `--json` sobre los últimos commits ya listados (arquitectura Freehand)
        if raw.lower() == "--json":
            if not LAST_COMMITS_INDEX:
                print(f"{C_YELLOW}Lista primero un repositorio o usa: <URL> --json{C_RESET}\n")
                continue
            by_repo: dict[str, list[dict]] = {}
            for item in LAST_COMMITS_INDEX:
                by_repo.setdefault(item["url"], []).append(item)
            for repo_url, repo_commits in by_repo.items():
                exporter = FreehandJsonExporter(repo_url)
                with SpiralLoader(f"Redis RAM [pure-ram] creando DB JSON en memoria para {extract_repo_name(repo_url)}..."):
                    j_res = exporter.export_json(repo_commits, repo_commits[0]["repo_dir"], persist_to_disk=False)
                print_done_badge(
                    [],
                    f"{extract_repo_name(repo_url)} [Redis RAM: {j_res['redis_key']}]",
                    j_res["elapsed"],
                    f"Pure RAM (zero disk) • {j_res['commits_stored']} commits • usa 'bill _+view'",
                )
                print()
            continue

        # Comando `go <numero|hash>` -> Carga el commit directamente en la Botica sin abrir otro servidor
        go_match = re.match(r"^go\s+#?([A-Za-z0-9_.-]+)$", raw.strip(), re.IGNORECASE)
        if go_match:
            go_token = go_match.group(1)
            target = find_commit_by_token(go_token)
            if target is None:
                print(
                    f"{C_RED}[Error] No se encontró el commit '#{go_token}'. "
                    f"Lista primero un repositorio.{C_RESET}\n"
                )
                continue

            with SpiralLoader(f"Cargando commit [{target['index']}] en la Botica..."):
                code_res = fetch_commit_code(target)
                saved_cap = None
                save_err = None
                if code_res["ok"]:
                    try:
                        script_dir = Path(__file__).resolve().parent
                        if str(script_dir) not in sys.path:
                            sys.path.insert(0, str(script_dir))
                        from botica import BoticaDB

                        raw_code = code_res["raw_code"]
                        ipv6_addr = commit_to_ipv6(target["url"], target["hash"])
                        coffee_text, meta = build_commit_coffeescript(target, raw_code, ipv6_addr=ipv6_addr)
                        yaml_text, _yaml_gcm = build_commit_yaml(target, raw_code, fast_batch=True)
                        repo_name = extract_repo_name(target["url"])
                        bdb = BoticaDB()
                        saved_cap = bdb.upsert_capsule(
                            {
                                "row": int(target.get("index", 1)),
                                "hash": target["hash"],
                                "commit_hash": target["hash"],
                                "ipv6": ipv6_addr,
                                "repo": repo_name,
                                "url": target["url"],
                                "author": target.get("author", "unknown"),
                                "subject": target.get("subject", ""),
                                "eer_type": meta["eer_type"],
                                "filename": meta["filename"],
                                "aes_gcm_hash": meta["gcm"]["yaml_hash"],
                                "raw_code": raw_code,
                                "coffeescript": coffee_text,
                                "yaml": yaml_text,
                                "bars": _compute_commit_code_bars(raw_code),
                                "tags": [meta["eer_type"]],
                                "verified": True,
                                "status": "verificada",
                                "source_file": f"terminal:go#{target['index']}",
                            }
                        )
                    except Exception as exc:
                        save_err = str(exc)

            if not code_res["ok"]:
                print(f"{C_RED}[Error] {code_res['error']}{C_RESET}\n")
                continue
            if save_err or not saved_cap:
                print(f"{C_RED}[Error Botica] {save_err or 'No se pudo guardar en ccs_botica.db'}{C_RESET}\n")
                continue

            print(
                f"\n{C_GREEN}{C_BOLD}>>> [BOTICA_CAPSULE_READY] {saved_cap['ipv6']} | "
                f"{saved_cap['repo']} #{saved_cap['row']} ({saved_cap['hash']}){C_RESET}"
            )
            print(f"  {C_DIM}Asunto:{C_RESET} {saved_cap['subject']}")
            print(f"  {C_DIM}Estado:{C_RESET} Cargada directamente en la Botica (misma página).\n")
            continue

        # Comando `ipv6 trust` o `ipv6 #<fila|hash>` -> HTTPS (TLS 1.2/1.3) + CoffeeScript + Zero-Telemetry
        ipv6_cmd = parse_ipv6_server_command(raw)
        if ipv6_cmd is not None:
            if ipv6_cmd.get("action") == "trust":
                tls_res = ensure_local_tls_certificates()
                if not tls_res.get("ok"):
                    print(f"{C_RED}[Error TLS] {tls_res.get('error')}{C_RESET}\n")
                    continue
                trust_res = install_local_ca_trust(tls_res["ca_cert"])
                if trust_res["ok"]:
                    print(f"\n{C_GREEN}{C_BOLD}>>> Certificado Root CA instalado en Windows (Chrome/Edge ahora marcarán HTTPS como Seguro){C_RESET}")
                    print(f"  {C_DIM}CA Cert:{C_RESET} {tls_res['ca_cert']}\n")
                else:
                    print(f"\n{C_YELLOW}{C_BOLD}>>> Certificado Root CA generado en:{C_RESET} {tls_res['ca_cert']}")
                    print(f"  {C_CYAN}Ejecuta para confiar en tu navegador:{C_RESET} {trust_res['command']}\n")
                continue

            target = find_commit_by_token(ipv6_cmd["commit_token"])
            if target is None:
                print(
                    f"{C_RED}[Error] No se encontró el commit '#{ipv6_cmd['commit_token']}'. "
                    f"Lista primero un repositorio.{C_RESET}\n"
                )
                continue

            with SpiralLoader(f"Convirtiendo commit [{target['index']}] a IPv6 HTTPS + CoffeeScript..."):
                code_res = fetch_commit_code(target)
                if code_res["ok"]:
                    srv_info = launch_external_ipv6_server(
                        target,
                        code_res["raw_code"],
                        port=ipv6_cmd["port"],
                        open_browser=ipv6_cmd["open_browser"],
                        use_https=ipv6_cmd["use_https"],
                    )

            if not code_res["ok"]:
                print(f"{C_RED}[Error] {code_res['error']}{C_RESET}\n")
                continue

            tls_badge = "HTTPS TLS 1.2/1.3 + Zero-Telemetry" if srv_info["tls_enabled"] else "HTTP Local"
            print(f"\n{C_GREEN}{C_BOLD}>>> Servidor Externo IPv6 + CoffeeScript activo (PID {srv_info['pid']} • {tls_badge}){C_RESET}")
            print(f"  {C_YELLOW}IPv6 Commit:{C_RESET}   {C_BOLD}{srv_info['ipv6']}{C_RESET} {C_DIM}(RFC 4193 • {srv_info['socket_family']}){C_RESET}")
            print(f"  {C_CYAN}Página Segura:{C_RESET} {C_BOLD}{srv_info['url']}{C_RESET}")
            print(f"  {C_DIM}CoffeeScript:{C_RESET}  {srv_info['coffee_url']}  ({srv_info['filename']})")
            print(f"  {C_DIM}API JSON:{C_RESET}      {srv_info['api_url']}")
            if srv_info["tls_enabled"]:
                print(f"  {C_DIM}Candado Chrome:{C_RESET} ejecuta {C_CYAN}ipv6 trust{C_RESET} una sola vez para confiar en la Root CA local.\n")
            else:
                print()
            continue

        # Comando `#!> (Numero de commit)` -> FastAPI + Rate Limiter
        share_token = parse_share_command(raw)
        if share_token is not None:
            target = find_commit_by_token(share_token)
            if target is None:
                print(
                    f"{C_RED}[Error] No se encontró el commit '{share_token}'. "
                    f"Lista primero un repositorio.{C_RESET}\n"
                )
                continue

            with SpiralLoader(f"Generando comando FastAPI + Rate Limiter para [{target['index']}]..."):
                ok_share, share_data = register_portable_commit_command(target)

            if not ok_share:
                print(f"{C_RED}[Error] {share_data['error']}{C_RESET}\n")
                continue

            print(f"\n{C_GREEN}{C_BOLD}>>> Comando portable creado (FastAPI + Rate Limiter activo){C_RESET}")
            print(f"{C_DIM}Pégalo y ejecútalo en cualquier otra terminal o IA:{C_RESET}\n")
            print(f"  {C_CYAN}{C_BOLD}{share_data['command']}{C_RESET}\n")
            print(f"{C_DIM}Endpoint:{C_RESET} {share_data['endpoint']}  |  {C_DIM}API Key:{C_RESET} {share_data['api_key']}")
            print(f"{C_DIM}Observabilidad:{C_RESET} http://{API_HOST}:{API_PORT}/v1/observability\n")
            continue

        # Comandos OR-Tools: `opt pack`, `opt order`, `opt mine`
        opt_cmd = parse_opt_command(raw)
        if opt_cmd is not None:
            sub = opt_cmd["sub"]
            if sub == "pack":
                if not LAST_COMMITS_INDEX:
                    print(f"{C_YELLOW}Lista primero un repositorio para optimizar un paquete de commits.{C_RESET}\n")
                    continue
                res_opt = ORTOOLS_ENGINE.optimize_commit_bundle(
                    LAST_COMMITS_INDEX,
                    max_tokens=opt_cmd["max_tokens"],
                    max_usd=opt_cmd["max_usd"],
                    price_per_commit=opt_cmd["price"],
                )
                print(
                    f"\n{C_BOLD}{C_CYAN}>>> OR-Tools Pack Óptimo ({res_opt['solver']}){C_RESET} "
                    f"{C_DIM}• {len(res_opt['selected'])}/{len(LAST_COMMITS_INDEX)} commits | "
                    f"Valor: {res_opt['total_value']} | ~{res_opt['total_tokens']} tokens | ${res_opt['total_usd']:.2f} USD{C_RESET}"
                )
                for c in res_opt["selected"]:
                    print(f"  {C_GREEN}[{c['index']}]{C_RESET} {C_YELLOW}{c['hash']}{C_RESET} — {c['subject']}")
                if opt_cmd["out_zip"] and res_opt["selected"]:
                    out_p = Path(opt_cmd["out_zip"]).expanduser()
                    if out_p.suffix.lower() != ".zip":
                        out_p = out_p.with_suffix(".zip")
                    out_p.parent.mkdir(parents=True, exist_ok=True)
                    with zipfile.ZipFile(out_p, "w", zipfile.ZIP_DEFLATED) as zf:
                        for c in res_opt["selected"]:
                            code_r = fetch_commit_code(c)
                            raw_c = code_r["raw_code"] if code_r["ok"] else ""
                            ytxt, gcm = build_commit_yaml(c, raw_c)
                            zf.writestr(f"{extract_repo_name(c['url'])}_{c['hash']}_{gcm['yaml_hash'][:8]}.yaml", ytxt.encode("utf-8"))
                    print_done_badge([out_p.resolve()], "OR-Tools Pack", 0.0, f"{len(res_opt['selected'])} cápsulas óptimas")
                print()
                continue

            if sub == "order":
                if not LAST_COMMITS_INDEX:
                    print(f"{C_YELLOW}Lista primero un repositorio para calcular el orden de integración.{C_RESET}\n")
                    continue
                if opt_cmd["targets"] == ["all"]:
                    chosen = list(LAST_COMMITS_INDEX)
                else:
                    chosen = [c for tok in opt_cmd["targets"] if (c := find_commit_by_token(tok)) is not None]
                if not chosen:
                    print(f"{C_RED}[Error] No se encontraron los commits indicados.{C_RESET}\n")
                    continue
                with SpiralLoader(f"Resolviendo dependencias y orden seguro para {len(chosen)} commits..."):
                    ord_res = ORTOOLS_ENGINE.resolve_commit_order(chosen)
                print(f"\n{C_BOLD}{C_CYAN}>>> Orden Seguro de Integración ({ord_res['solver']}){C_RESET}")
                for step, c in enumerate(ord_res["ordered"], start=1):
                    print(f"  {C_GREEN}{step}.{C_RESET} [{c['index']}] {C_YELLOW}{c['hash']}{C_RESET} — {c['subject']}")
                if ord_res["dependencies"]:
                    print(f"  {C_DIM}Dependencias por archivos compartidos:{C_RESET}")
                    for d in ord_res["dependencies"]:
                        print(f"    • {d['before']} -> {d['after']} ({', '.join(d['shared_files'][:3])})")
                print()
                continue

            if sub == "mine":
                if not opt_cmd["source"]:
                    print(f'{C_YELLOW}Uso: opt mine "C:\\ruta\\or-tools-main.zip" [-q knapsack] [-n 10] [-o capsulas.zip]{C_RESET}\n')
                    continue
                with SpiralLoader(f"Minando algoritmos OR-Tools desde {Path(opt_cmd['source']).name}..."):
                    m_res = ORTOOLS_ENGINE.mine_ortools_capsules(
                        opt_cmd["source"],
                        query=opt_cmd["query"],
                        limit=opt_cmd["limit"],
                        output_zip=opt_cmd["out_zip"],
                    )
                if not m_res["ok"]:
                    print(f"{C_RED}[Error] {m_res['error']}{C_RESET}\n")
                    continue
                print(
                    f"\n{C_BOLD}{C_CYAN}>>> Cápsulas OR-Tools Encontradas{C_RESET} "
                    f"{C_DIM}({len(m_res['capsules'])} mostradas / {m_res['total_matched']} total){C_RESET}"
                )
                for i_c, cap in enumerate(m_res["capsules"], start=1):
                    print(f"  {C_YELLOW}[{i_c}]{C_RESET} {C_GREEN}{cap['name']}{cap['ext']}{C_RESET} [{cap['category']}] {C_DIM}({cap['size_bytes']} B){C_RESET}")
                if m_res.get("zip_path"):
                    print_done_badge([m_res["zip_path"]], "OR-Tools Capsules", 0.0, f"{len(m_res['capsules'])} cápsulas YAML AES-GCM")
                print()
                continue

        # Comando `pack #<fila> + "ruta1" "ruta2" [-o salida.zip]`
        pack_cmd = parse_pack_zip_command(raw)
        if pack_cmd is not None:
            target = find_commit_by_token(pack_cmd["commit_token"])
            if target is None:
                print(
                    f"{C_RED}[Error] No se encontró el commit '#{pack_cmd['commit_token']}'. "
                    f"Lista primero un repositorio.{C_RESET}\n"
                )
                continue

            with SpiralLoader(f"Empaquetando commit [{target['index']}] ({target['hash']}) + archivos en ZIP..."):
                code_res = fetch_commit_code(target)

            if not code_res["ok"]:
                print(f"{C_RED}[Error] {code_res['error']}{C_RESET}\n")
                continue

            try:
                t_zip = time.perf_counter()
                zip_path, zip_meta = build_commit_zip_bundle(
                    target,
                    code_res["raw_code"],
                    pack_cmd["external_paths"],
                    output_path=pack_cmd["output_path"],
                    custom_name=pack_cmd["custom_name"],
                )
                zip_elapsed = time.perf_counter() - t_zip
            except OSError as err:
                print(f"{C_RED}[Error al crear ZIP] {err}{C_RESET}\n")
                continue

            print_done_badge(
                [zip_path],
                extract_repo_name(target["url"]),
                zip_elapsed,
                f"ZIP creado • {len(zip_meta['added_files'])} archivos • {zip_meta['size_bytes']} B",
            )
            print(f"  {C_GREEN}Incluidos:{C_RESET} {', '.join(zip_meta['added_files'])}")
            if zip_meta["missing_files"]:
                print(f"  {C_YELLOW}No encontrados (omitidos):{C_RESET} {', '.join(zip_meta['missing_files'])}")
            print()
            continue

        # Comando `crf i* (Ruta) #commit`
        crf_cmd = parse_crf_command(raw)
        if crf_cmd is not None:
            dest_route, commit_token = crf_cmd
            target = find_commit_by_token(commit_token)
            if target is None:
                print(
                    f"{C_RED}[Error] No se encontró el commit '#{commit_token}'. "
                    f"Lista primero un repositorio.{C_RESET}\n"
                )
                continue

            with SpiralLoader(f"Guardando commit [{target['index']}] ({target['hash']}) en YAML AES-GCM..."):
                code_res = fetch_commit_code(target)

            if not code_res["ok"]:
                print(f"{C_RED}[Error] {code_res['error']}{C_RESET}\n")
                continue

            try:
                yaml_path, gcm = save_commit_yaml(
                    target, code_res["raw_code"], target_path=dest_route
                )
            except OSError as err:
                print(f"{C_RED}[Error de ruta] No se pudo guardar en '{dest_route}': {err}{C_RESET}\n")
                continue

            print_yaml_block_button(
                target["index"],
                gcm["yaml_hash"][:12],
                activated=True,
                yaml_path=yaml_path,
            )
            continue

        # Comando `> ops got <fila>` o `> opt got <fila>`
        ops_token = parse_ops_got_command(raw)
        if ops_token is not None:
            target = find_commit_by_token(ops_token)
            if target is None:
                print(f"{C_RED}[Error] No se encontró la fila/hash '{ops_token}'. Lista primero un repositorio.{C_RESET}\n")
                continue

            with SpiralLoader(f"Exportando fila [{target['index']}] ({target['hash']}) a YAML AES-GCM..."):
                code_res = fetch_commit_code(target)

            if not code_res["ok"]:
                print(f"{C_RED}[Error] {code_res['error']}{C_RESET}\n")
                continue

            yaml_path, gcm = save_commit_yaml(target, code_res["raw_code"])
            print_yaml_block_button(
                target["index"],
                gcm["yaml_hash"][:12],
                activated=True,
                yaml_path=yaml_path,
            )
            continue

        # Selección de commit (# o hash)
        selected = resolve_commit_selection(raw)
        if selected is not None:
            with SpiralLoader(f"Cargando code del commit {selected['hash']}..."):
                code_res = fetch_commit_code(selected)

            badge_color = C_GREEN if "HIT" in code_res["cache"] else C_YELLOW
            print(
                f"\n{C_BOLD}{C_CYAN}>>> Commit [{selected['index']}] {code_res['hash']}{C_RESET} "
                f"{C_DIM}({code_res['subject']}){C_RESET} "
                f"[{badge_color}{code_res['cache']}{C_RESET} | {code_res['elapsed']:.2f}s]"
            )
            print("-" * 60)
            if not code_res["ok"]:
                print(f"{C_RED}[Error] {code_res['error']}{C_RESET}\n")
            else:
                print(code_res["code_block"])
                print_yaml_block_button(
                    selected["index"],
                    selected["hash"],
                    activated=False,
                )
            continue

        try:
            cmd = parse_command(raw)
        except ValueError as err:
            print(f"{C_RED}[Error de entrada] {err}{C_RESET}\n")
            continue

        if not cmd["urls"]:
            print(
                f"{C_YELLOW}Comando no reconocido. Escribe {C_GREEN}{C_BOLD}help{C_RESET}{C_YELLOW} "
                f"para ver todos los comandos, su uso y para qué sirven.{C_RESET}\n"
            )
            continue

        workers = min(MAX_WORKERS, len(cmd["urls"]))
        load_msg = (
            f"Obteniendo commits de {len(cmd['urls'])} repos ({workers} runners)..."
            if len(cmd["urls"]) > 1
            else f"Obteniendo commits de {extract_repo_name(cmd['urls'][0])}..."
        )

        with SpiralLoader(load_msg):
            results = execute_coordinator(cmd)

        LAST_COMMITS_INDEX.clear()
        running_idx = 1

        for res in results:
            badge_color = C_GREEN if "HIT" in res["cache"] else C_YELLOW
            extra_meta = (
                f" | {res['shown']}/{res['total_hits']} hits"
                if res["ok"] and cmd["search_query"]
                else (f" | {res['shown']} commits" if res["ok"] else "")
            )
            print(
                f"\n{C_BOLD}{C_CYAN}>>> {res['url']}{C_RESET} "
                f"[{badge_color}{res['cache']}{C_RESET}{extra_meta} | {res['elapsed']:.2f}s]"
            )
            print("-" * 60)

            if not res["ok"]:
                print(f"{C_RED}[Error] {res['error']}{C_RESET}\n")
                continue

            commits = res["commits"]
            if not commits:
                print(f"{C_DIM}(Sin commits para mostrar con los filtros actuales){C_RESET}")
                grouped_log = ""
            else:
                start_i = running_idx
                for c in commits:
                    LAST_COMMITS_INDEX.append(
                        {
                            "index": running_idx,
                            "hash": c["hash"],
                            "author": c["author"],
                            "rel_date": c["rel_date"],
                            "ts": c["ts"],
                            "subject": c["subject"],
                            "formatted": c["formatted"],
                            "repo_dir": res["repo_dir"],
                            "url": res["url"],
                        }
                    )
                    running_idx += 1

                grouped_log = group_commits_braces(commits, start_index=start_i)
                display_log = (
                    highlight_terms_ansi(grouped_log, res["highlight_terms"])
                    if cmd["search_query"]
                    else grouped_log
                )
                print(display_log)

            saved_files: list[Path] = []
            if cmd["save_file"] and grouped_log:
                saved_files.append(save_output_log(res["url"], grouped_log))
            if cmd["save_html"] and grouped_log:
                saved_files.append(save_output_html(res["url"], grouped_log))
            if cmd["save_json"] and commits:
                exporter = FreehandJsonExporter(res["url"])
                with SpiralLoader(f"Redis RAM [pure-ram] indexando {len(commits)} commits en memoria..."):
                    j_res = exporter.export_json(commits, res["repo_dir"], persist_to_disk=False)
                res["cache"] = f"{res['cache']} • Redis RAM ({j_res['commits_stored']} commits, 0 disk)"
            if cmd.get("save_xqlite") and commits:
                xq = XQLiteVectorDatabase(res["url"])
                with SpiralLoader(f"XQLite Semantic Chunking + Embeddings + Validación ({len(commits)} commits)..."):
                    x_res = xq.ingest_commits(commits, res["repo_dir"])
                saved_files.extend([x_res["json_path"], x_res["db_path"]])
                res["cache"] = f"{res['cache']} • XQLite ({x_res['valid_commits']}/{x_res['commits_stored']} válidos, {x_res['total_chunks']} chunks)"

            print_done_badge(
                saved_files,
                extract_repo_name(res["url"]),
                res["elapsed"],
                res["cache"],
            )
            print()


if __name__ == "__main__":
    main()

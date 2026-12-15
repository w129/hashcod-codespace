"""
Almacén SQLite + FTS5 para la Botica de Cápsulas de Commit.
"""

from __future__ import annotations

from datetime import datetime, timezone
import json
import os
from pathlib import Path
import sqlite3
import threading
from typing import Any
import uuid

from .crypto_verify import commit_to_ipv6_deterministic, sha256_text


def default_botica_db_path() -> Path:
    env_path = os.environ.get("CCS_BOTICA_DB", "").strip()
    if env_path:
        return Path(env_path)
    return Path(__file__).resolve().parent.parent / "ccs_botica.db"


def _utc_now() -> str:
    return datetime.now(timezone.utc).isoformat()


def _sanitize_fts_query(query: str) -> str:
    tokens = [tok.strip() for tok in (query or "").replace('"', " ").split() if tok.strip()]
    if not tokens:
        return ""
    cleaned = []
    for tok in tokens:
        alnum = "".join(ch for ch in tok if ch.isalnum() or ch in ("_", "-", "."))
        if alnum:
            cleaned.append(f'"{alnum}"*')
    return " ".join(cleaned)


class BoticaDB:
    """Persistencia thread-safe de cápsulas, índice FTS5 y fórmulas compuestas."""

    def __init__(self, db_path: Path | str | None = None) -> None:
        self.db_path = Path(db_path) if db_path else default_botica_db_path()
        self._lock = threading.RLock()
        self._init_schema()

    def _connect(self) -> sqlite3.Connection:
        conn = sqlite3.connect(str(self.db_path), timeout=10)
        conn.row_factory = sqlite3.Row
        return conn

    def _init_schema(self) -> None:
        with self._lock:
            conn = self._connect()
            try:
                conn.execute("PRAGMA journal_mode=WAL;")
                conn.execute("PRAGMA foreign_keys=ON;")
                conn.execute(
                    """
                    CREATE TABLE IF NOT EXISTS capsules (
                        ipv6 TEXT PRIMARY KEY,
                        hash TEXT NOT NULL,
                        commit_hash TEXT NOT NULL DEFAULT '',
                        row_num INTEGER NOT NULL DEFAULT 1,
                        repo TEXT NOT NULL DEFAULT 'local',
                        url TEXT NOT NULL DEFAULT '',
                        author TEXT NOT NULL DEFAULT 'unknown',
                        subject TEXT NOT NULL DEFAULT '',
                        eer_type TEXT NOT NULL DEFAULT 'commit',
                        filename TEXT NOT NULL DEFAULT 'commit.coffee',
                        aes_gcm_hash TEXT NOT NULL DEFAULT '',
                        status TEXT NOT NULL DEFAULT 'borrador',
                        tags_json TEXT NOT NULL DEFAULT '[]',
                        description TEXT NOT NULL DEFAULT '',
                        mcsi_notes TEXT NOT NULL DEFAULT '',
                        raw_code TEXT NOT NULL DEFAULT '',
                        coffeescript TEXT NOT NULL DEFAULT '',
                        yaml_text TEXT NOT NULL DEFAULT '',
                        bars_json TEXT NOT NULL DEFAULT '[]',
                        sha256 TEXT NOT NULL DEFAULT '',
                        verified INTEGER NOT NULL DEFAULT 0,
                        source_file TEXT NOT NULL DEFAULT '',
                        created_at TEXT NOT NULL,
                        updated_at TEXT NOT NULL
                    )
                    """
                )
                conn.execute(
                    """
                    CREATE VIRTUAL TABLE IF NOT EXISTS capsules_fts USING fts5(
                        ipv6 UNINDEXED,
                        hash,
                        repo,
                        author,
                        subject,
                        eer_type,
                        tags,
                        description,
                        raw_code
                    )
                    """
                )
                conn.execute(
                    """
                    CREATE TABLE IF NOT EXISTS formulas (
                        id TEXT PRIMARY KEY,
                        name TEXT NOT NULL,
                        description TEXT NOT NULL DEFAULT '',
                        capsule_ids_json TEXT NOT NULL DEFAULT '[]',
                        mcsi_notes TEXT NOT NULL DEFAULT '',
                        created_at TEXT NOT NULL,
                        updated_at TEXT NOT NULL
                    )
                    """
                )
                conn.commit()
            finally:
                conn.close()

    def _row_to_dict(self, row: sqlite3.Row, include_heavy: bool = True) -> dict[str, Any]:
        tags = []
        bars = []
        try:
            tags = json.loads(row["tags_json"] or "[]")
        except Exception:
            tags = []
        try:
            bars = json.loads(row["bars_json"] or "[]")
        except Exception:
            bars = []
        item: dict[str, Any] = {
            "ipv6": row["ipv6"],
            "hash": row["hash"],
            "commit_hash": row["commit_hash"],
            "row": int(row["row_num"]),
            "repo": row["repo"],
            "url": row["url"],
            "author": row["author"],
            "subject": row["subject"],
            "eer_type": row["eer_type"],
            "filename": row["filename"],
            "aes_gcm_hash": row["aes_gcm_hash"],
            "status": row["status"],
            "tags": tags if isinstance(tags, list) else [],
            "description": row["description"],
            "mcsi_notes": row["mcsi_notes"],
            "bars": bars if isinstance(bars, list) else [],
            "sha256": row["sha256"],
            "verified": bool(row["verified"]),
            "source_file": row["source_file"],
            "created_at": row["created_at"],
            "updated_at": row["updated_at"],
            "code_size": len((row["raw_code"] or row["coffeescript"] or "").encode("utf-8")),
        }
        if include_heavy:
            item["raw_code"] = row["raw_code"]
            item["coffeescript"] = row["coffeescript"]
            item["yaml"] = row["yaml_text"]
        return item

    def _sync_fts(self, conn: sqlite3.Connection, ipv6: str) -> None:
        conn.execute("DELETE FROM capsules_fts WHERE ipv6 = ?", (ipv6,))
        row = conn.execute("SELECT * FROM capsules WHERE ipv6 = ?", (ipv6,)).fetchone()
        if row is None:
            return
        try:
            tags_str = " ".join(str(t) for t in json.loads(row["tags_json"] or "[]"))
        except Exception:
            tags_str = ""
        conn.execute(
            """
            INSERT INTO capsules_fts (ipv6, hash, repo, author, subject, eer_type, tags, description, raw_code)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                row["ipv6"],
                row["hash"],
                row["repo"],
                row["author"],
                row["subject"],
                row["eer_type"],
                tags_str,
                row["description"],
                row["raw_code"] or row["coffeescript"],
            ),
        )

    def upsert_capsule(self, payload: dict[str, Any]) -> dict[str, Any]:
        """Inserta o actualiza una cápsula preservando notas/etiquetas curadas si ya existía."""
        now = _utc_now()
        url = str(payload.get("url") or "")
        commit_hash = str(payload.get("commit_hash") or payload.get("hash") or "")
        cap_hash = str(payload.get("hash") or commit_hash or sha256_text(url + now)[:12])
        ipv6 = str(payload.get("ipv6") or "").strip() or commit_to_ipv6_deterministic(url or payload.get("repo", ""), cap_hash)

        raw_code = str(payload.get("raw_code") or "")
        coffee = str(payload.get("coffeescript") or "")
        yaml_text = str(payload.get("yaml") or payload.get("yaml_text") or "")
        computed_sha = str(payload.get("sha256") or "") or sha256_text(raw_code or coffee or yaml_text)

        tags_in = payload.get("tags")
        tags_list = [str(t).strip() for t in tags_in if str(t).strip()] if isinstance(tags_in, list) else []
        bars_in = payload.get("bars") if isinstance(payload.get("bars"), list) else []

        with self._lock:
            conn = self._connect()
            try:
                existing = conn.execute("SELECT * FROM capsules WHERE ipv6 = ?", (ipv6,)).fetchone()
                if existing is not None:
                    # Preserva metadatos curados manualmente si el nuevo payload viene vacío
                    if not tags_list:
                        try:
                            tags_list = json.loads(existing["tags_json"] or "[]")
                        except Exception:
                            tags_list = []
                    desc = str(payload.get("description") or existing["description"] or "")
                    mcsi_notes = str(payload.get("mcsi_notes") or existing["mcsi_notes"] or "")
                    status = str(payload.get("status") or existing["status"] or "borrador")
                    created_at = existing["created_at"]
                    raw_code = raw_code or existing["raw_code"]
                    coffee = coffee or existing["coffeescript"]
                    yaml_text = yaml_text or existing["yaml_text"]
                    verified = int(bool(payload.get("verified", existing["verified"])))
                else:
                    desc = str(payload.get("description") or "")
                    mcsi_notes = str(payload.get("mcsi_notes") or "")
                    status = str(payload.get("status") or ("verificada" if payload.get("verified") else "borrador"))
                    created_at = now
                    verified = int(bool(payload.get("verified", False)))

                conn.execute(
                    """
                    INSERT INTO capsules (
                        ipv6, hash, commit_hash, row_num, repo, url, author, subject,
                        eer_type, filename, aes_gcm_hash, status, tags_json, description,
                        mcsi_notes, raw_code, coffeescript, yaml_text, bars_json,
                        sha256, verified, source_file, created_at, updated_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    ON CONFLICT(ipv6) DO UPDATE SET
                        hash = excluded.hash,
                        commit_hash = excluded.commit_hash,
                        row_num = excluded.row_num,
                        repo = excluded.repo,
                        url = excluded.url,
                        author = excluded.author,
                        subject = excluded.subject,
                        eer_type = excluded.eer_type,
                        filename = excluded.filename,
                        aes_gcm_hash = excluded.aes_gcm_hash,
                        status = excluded.status,
                        tags_json = excluded.tags_json,
                        description = excluded.description,
                        mcsi_notes = excluded.mcsi_notes,
                        raw_code = excluded.raw_code,
                        coffeescript = excluded.coffeescript,
                        yaml_text = excluded.yaml_text,
                        bars_json = excluded.bars_json,
                        sha256 = excluded.sha256,
                        verified = excluded.verified,
                        source_file = excluded.source_file,
                        updated_at = excluded.updated_at
                    """,
                    (
                        ipv6,
                        cap_hash,
                        commit_hash or cap_hash,
                        int(payload.get("row", 1) or 1),
                        str(payload.get("repo") or "local"),
                        url,
                        str(payload.get("author") or "unknown"),
                        str(payload.get("subject") or ""),
                        str(payload.get("eer_type") or "commit"),
                        str(payload.get("filename") or f"{cap_hash[:10]}.coffee"),
                        str(payload.get("aes_gcm_hash") or ""),
                        status if status in ("borrador", "verificada", "archivada") else "borrador",
                        json.dumps(tags_list, ensure_ascii=False),
                        desc,
                        mcsi_notes,
                        raw_code,
                        coffee,
                        yaml_text,
                        json.dumps(bars_in, ensure_ascii=False),
                        computed_sha,
                        verified,
                        str(payload.get("source_file") or ""),
                        created_at,
                        now,
                    ),
                )
                self._sync_fts(conn, ipv6)
                conn.commit()
                saved = conn.execute("SELECT * FROM capsules WHERE ipv6 = ?", (ipv6,)).fetchone()
                return self._row_to_dict(saved, include_heavy=True)
            finally:
                conn.close()

    def get_capsule(self, key: str, include_heavy: bool = True) -> dict[str, Any] | None:
        token = (key or "").strip()
        if not token:
            return None
        with self._lock:
            conn = self._connect()
            try:
                row = conn.execute(
                    "SELECT * FROM capsules WHERE ipv6 = ? OR hash = ? OR commit_hash = ? LIMIT 1",
                    (token, token, token),
                ).fetchone()
                return self._row_to_dict(row, include_heavy=include_heavy) if row else None
            finally:
                conn.close()

    def list_capsules(
        self,
        q: str = "",
        repo: str = "",
        author: str = "",
        eer_type: str = "",
        status: str = "",
        tag: str = "",
        limit: int = 100,
        offset: int = 0,
    ) -> dict[str, Any]:
        limit = max(1, min(int(limit or 100), 500))
        offset = max(0, int(offset or 0))
        where: list[str] = []
        params: list[Any] = []

        if repo:
            where.append("c.repo = ?")
            params.append(repo)
        if author:
            where.append("c.author = ?")
            params.append(author)
        if eer_type:
            where.append("c.eer_type = ?")
            params.append(eer_type)
        if status:
            where.append("c.status = ?")
            params.append(status)
        if tag:
            where.append("c.tags_json LIKE ?")
            params.append(f'%"{tag}"%')

        fts_q = _sanitize_fts_query(q)
        with self._lock:
            conn = self._connect()
            try:
                if fts_q:
                    where.append("c.ipv6 IN (SELECT ipv6 FROM capsules_fts WHERE capsules_fts MATCH ?)")
                    params.append(fts_q)
                where_sql = ("WHERE " + " AND ".join(where)) if where else ""
                total = conn.execute(f"SELECT COUNT(*) FROM capsules c {where_sql}", params).fetchone()[0]
                rows = conn.execute(
                    f"SELECT c.* FROM capsules c {where_sql} ORDER BY c.updated_at DESC LIMIT ? OFFSET ?",
                    params + [limit, offset],
                ).fetchall()
                items = [self._row_to_dict(r, include_heavy=False) for r in rows]
                return {"total": int(total), "items": items, "facets": self._get_facets_conn(conn)}
            finally:
                conn.close()

    def search_capsules(self, q: str, limit: int = 25) -> list[dict[str, Any]]:
        fts_q = _sanitize_fts_query(q)
        if not fts_q:
            return []
        limit = max(1, min(int(limit or 25), 100))
        with self._lock:
            conn = self._connect()
            try:
                rows = conn.execute(
                    """
                    SELECT c.*, bm25(capsules_fts) AS rank,
                           snippet(capsules_fts, 8, '«', '»', '…', 18) AS code_snippet
                    FROM capsules_fts
                    JOIN capsules c ON c.ipv6 = capsules_fts.ipv6
                    WHERE capsules_fts MATCH ?
                    ORDER BY rank
                    LIMIT ?
                    """,
                    (fts_q, limit),
                ).fetchall()
                out = []
                for r in rows:
                    item = self._row_to_dict(r, include_heavy=False)
                    item["rank"] = float(r["rank"])
                    item["snippet"] = r["code_snippet"] or ""
                    out.append(item)
                return out
            finally:
                conn.close()

    def _get_facets_conn(self, conn: sqlite3.Connection) -> dict[str, Any]:
        repos = [r[0] for r in conn.execute("SELECT DISTINCT repo FROM capsules WHERE repo != '' ORDER BY repo")]
        authors = [r[0] for r in conn.execute("SELECT DISTINCT author FROM capsules WHERE author != '' ORDER BY author")]
        eer_types = [r[0] for r in conn.execute("SELECT DISTINCT eer_type FROM capsules WHERE eer_type != '' ORDER BY eer_type")]
        statuses = dict(conn.execute("SELECT status, COUNT(*) FROM capsules GROUP BY status").fetchall())
        tag_counts: dict[str, int] = {}
        for (tj,) in conn.execute("SELECT tags_json FROM capsules"):
            try:
                for t in json.loads(tj or "[]"):
                    ts = str(t).strip()
                    if ts:
                        tag_counts[ts] = tag_counts.get(ts, 0) + 1
            except Exception:
                pass
        tags = sorted(tag_counts.keys())
        return {
            "repos": repos,
            "authors": authors,
            "eer_types": eer_types,
            "statuses": statuses,
            "tags": tags,
        }

    def update_capsule_meta(
        self,
        key: str,
        description: str | None = None,
        tags: list[str] | None = None,
        status: str | None = None,
        mcsi_notes: str | None = None,
        verified: bool | None = None,
        subject: str | None = None,
        repo: str | None = None,
        author: str | None = None,
        eer_type: str | None = None,
        raw_code: str | None = None,
        coffeescript: str | None = None,
        yaml_text: str | None = None,
    ) -> dict[str, Any] | None:
        with self._lock:
            conn = self._connect()
            try:
                row = conn.execute(
                    "SELECT * FROM capsules WHERE ipv6 = ? OR hash = ? LIMIT 1",
                    (key, key),
                ).fetchone()
                if row is None:
                    return None
                ipv6 = row["ipv6"]
                new_desc = row["description"] if description is None else str(description)
                new_tags = row["tags_json"] if tags is None else json.dumps(
                    [str(t).strip() for t in tags if str(t).strip()], ensure_ascii=False
                )
                new_status = row["status"]
                if status in ("borrador", "verificada", "archivada"):
                    new_status = status
                new_mcsi = row["mcsi_notes"] if mcsi_notes is None else str(mcsi_notes)
                new_ver = row["verified"] if verified is None else int(bool(verified))
                new_subject = row["subject"] if subject is None else str(subject)
                new_repo = row["repo"] if repo is None else (str(repo).strip() or row["repo"])
                new_author = row["author"] if author is None else (str(author).strip() or row["author"])
                new_eer = row["eer_type"] if eer_type is None else (str(eer_type).strip() or row["eer_type"])
                new_raw = row["raw_code"] if raw_code is None else str(raw_code)
                new_coffee = row["coffeescript"] if coffeescript is None else str(coffeescript)
                new_yaml = row["yaml_text"] if yaml_text is None else str(yaml_text)

                code_changed = (raw_code is not None) or (coffeescript is not None) or (yaml_text is not None)
                new_sha = sha256_text(new_raw or new_coffee or new_yaml) if code_changed else row["sha256"]
                if raw_code is not None:
                    lines = new_raw.splitlines()
                    adds = sum(1 for ln in lines if ln.startswith("+") and not ln.startswith("+++"))
                    dels = sum(1 for ln in lines if ln.startswith("-") and not ln.startswith("---"))
                    files = sum(1 for ln in lines if ln.startswith("diff --git "))
                    new_bars = json.dumps(
                        [
                            {"label": "Diff lines", "value": min(100, max(12, len(lines))), "color": "#18181b"},
                            {"label": "Additions", "value": min(100, max(8, adds * 2)), "color": "#52525b"},
                            {"label": "Deletions", "value": min(100, max(8, dels * 2)), "color": "#a1a1aa"},
                            {"label": "Files", "value": min(100, max(10, files * 18)), "color": "#27272a"},
                        ]
                    )
                else:
                    new_bars = row["bars_json"]

                conn.execute(
                    """
                    UPDATE capsules
                    SET description = ?, tags_json = ?, status = ?, mcsi_notes = ?, verified = ?,
                        subject = ?, repo = ?, author = ?, eer_type = ?,
                        raw_code = ?, coffeescript = ?, yaml_text = ?, sha256 = ?, bars_json = ?,
                        updated_at = ?
                    WHERE ipv6 = ?
                    """,
                    (
                        new_desc,
                        new_tags,
                        new_status,
                        new_mcsi,
                        new_ver,
                        new_subject,
                        new_repo,
                        new_author,
                        new_eer,
                        new_raw,
                        new_coffee,
                        new_yaml,
                        new_sha,
                        new_bars,
                        _utc_now(),
                        ipv6,
                    ),
                )
                self._sync_fts(conn, ipv6)
                conn.commit()
                updated = conn.execute("SELECT * FROM capsules WHERE ipv6 = ?", (ipv6,)).fetchone()
                return self._row_to_dict(updated, include_heavy=True)
            finally:
                conn.close()

    def delete_capsule(self, key: str) -> bool:
        with self._lock:
            conn = self._connect()
            try:
                row = conn.execute(
                    "SELECT ipv6 FROM capsules WHERE ipv6 = ? OR hash = ? LIMIT 1",
                    (key, key),
                ).fetchone()
                if row is None:
                    return False
                ipv6 = row["ipv6"]
                conn.execute("DELETE FROM capsules WHERE ipv6 = ?", (ipv6,))
                conn.execute("DELETE FROM capsules_fts WHERE ipv6 = ?", (ipv6,))
                conn.commit()
                return True
            finally:
                conn.close()

    def count_capsules(self) -> int:
        with self._lock:
            conn = self._connect()
            try:
                return int(conn.execute("SELECT COUNT(*) FROM capsules").fetchone()[0])
            finally:
                conn.close()

    # ---------- Fórmulas (recetas multi-cápsula) ----------

    def list_formulas(self) -> list[dict[str, Any]]:
        with self._lock:
            conn = self._connect()
            try:
                rows = conn.execute("SELECT * FROM formulas ORDER BY updated_at DESC").fetchall()
                out = []
                for r in rows:
                    try:
                        ids = json.loads(r["capsule_ids_json"] or "[]")
                    except Exception:
                        ids = []
                    out.append(
                        {
                            "id": r["id"],
                            "name": r["name"],
                            "description": r["description"],
                            "capsule_ids": ids,
                            "mcsi_notes": r["mcsi_notes"],
                            "created_at": r["created_at"],
                            "updated_at": r["updated_at"],
                        }
                    )
                return out
            finally:
                conn.close()

    def save_formula(
        self,
        name: str,
        capsule_ids: list[str],
        description: str = "",
        mcsi_notes: str = "",
        formula_id: str | None = None,
    ) -> dict[str, Any]:
        now = _utc_now()
        fid = (formula_id or "").strip() or f"frm-{uuid.uuid4().hex[:10]}"
        clean_ids = [str(cid).strip() for cid in capsule_ids if str(cid).strip()]
        with self._lock:
            conn = self._connect()
            try:
                existing = conn.execute("SELECT created_at FROM formulas WHERE id = ?", (fid,)).fetchone()
                created_at = existing["created_at"] if existing else now
                conn.execute(
                    """
                    INSERT INTO formulas (id, name, description, capsule_ids_json, mcsi_notes, created_at, updated_at)
                    VALUES (?, ?, ?, ?, ?, ?, ?)
                    ON CONFLICT(id) DO UPDATE SET
                        name = excluded.name,
                        description = excluded.description,
                        capsule_ids_json = excluded.capsule_ids_json,
                        mcsi_notes = excluded.mcsi_notes,
                        updated_at = excluded.updated_at
                    """,
                    (fid, name.strip() or "Fórmula sin título", description, json.dumps(clean_ids), mcsi_notes, created_at, now),
                )
                conn.commit()
                return {
                    "id": fid,
                    "name": name.strip() or "Fórmula sin título",
                    "description": description,
                    "capsule_ids": clean_ids,
                    "mcsi_notes": mcsi_notes,
                    "created_at": created_at,
                    "updated_at": now,
                }
            finally:
                conn.close()

    def delete_formula(self, formula_id: str) -> bool:
        with self._lock:
            conn = self._connect()
            try:
                cur = conn.execute("DELETE FROM formulas WHERE id = ?", (formula_id,))
                conn.commit()
                return cur.rowcount > 0
            finally:
                conn.close()

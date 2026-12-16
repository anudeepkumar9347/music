import errno
import mimetypes
import os
import hashlib
import io
import json
import re
import secrets
import shutil
import sqlite3
import subprocess
import tempfile
import threading
import time
import zipfile
import urllib.error
import urllib.parse
import urllib.request
from difflib import SequenceMatcher
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from dotenv import load_dotenv
from fastapi import Depends, FastAPI, File, Form, Header, HTTPException, Query, Request, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from starlette.background import BackgroundTask
from pydantic import BaseModel
from .system_metrics import system_metrics
try:
    from PIL import Image
except ImportError:
    Image = None

API_ROOT = Path(__file__).resolve().parents[1]
REPOSITORY_ROOT = API_ROOT.parent.parent
PROJECT_ROOT = REPOSITORY_ROOT if (REPOSITORY_ROOT / "nas").is_dir() else API_ROOT
load_dotenv(PROJECT_ROOT / "nas" / ".env", override=False)
default_data_root = "/data" if PROJECT_ROOT == API_ROOT else str(PROJECT_ROOT / "data")
DATA_ROOT = Path(os.getenv("DATA_ROOT", default_data_root)).expanduser()
if not DATA_ROOT.is_absolute():
    DATA_ROOT = PROJECT_ROOT / DATA_ROOT
MEDIA_ROOT = Path(os.getenv("MEDIA_ROOT", str(DATA_ROOT / "media"))).expanduser()
DB_PATH = Path(os.getenv("DB_PATH", str(DATA_ROOT / "nas.db"))).expanduser()
if not MEDIA_ROOT.is_absolute():
    MEDIA_ROOT = PROJECT_ROOT / MEDIA_ROOT
if not DB_PATH.is_absolute():
    DB_PATH = PROJECT_ROOT / DB_PATH
IMPORT_ROOT = MEDIA_ROOT.parent / "import"
UPLOAD_SESSION_ROOT = DATA_ROOT / "upload-sessions"
ARTWORK_ROOT = MEDIA_ROOT.parent / "artwork"
API_TOKEN = os.getenv("API_TOKEN", "orbit-local-dev-token")
def normalize_omdb_key(value: str) -> str:
    configured = value.strip()
    if configured.lower().startswith(("http://", "https://")):
        parsed = urllib.parse.urlparse(configured)
        if parsed.hostname not in {"omdbapi.com", "www.omdbapi.com"}:
            return ""
        return urllib.parse.parse_qs(parsed.query).get("apikey", [""])[0].strip()
    if configured.lower().startswith("apikey="):
        configured = configured.split("=", 1)[1]
    return configured.strip()


OMDB_API_KEY = normalize_omdb_key(os.getenv("OMDB_API_KEY", ""))
ACOUSTID_APP_KEY = os.getenv("ACOUSTID_APP_KEY", "").strip()
ITUNES_COUNTRY = os.getenv("ITUNES_COUNTRY", "IN").strip().upper()
METADATA_USER_AGENT = os.getenv("METADATA_USER_AGENT", "OrbitNAS/0.1 (https://github.com/anudeepkumar9347/nas)")
MAX_UPLOAD_BYTES = int(os.getenv("MAX_UPLOAD_BYTES", str(20 * 1024 * 1024 * 1024)))
MAX_UPLOAD_CHUNK_BYTES = 16 * 1024 * 1024
RATE_WINDOW_SECONDS = 60
RATE_LIMIT = 120
REQUESTS: dict[str, list[float]] = {}
UPLOAD_SESSION_LOCK = threading.Lock()
MUSICBRAINZ_LAST_REQUEST = 0.0
MUSICBRAINZ_LOCK = threading.Lock()
ITUNES_LOCK = threading.Lock()
ITUNES_LAST_REQUEST = 0.0
MEDIA_ROOT.mkdir(parents=True, exist_ok=True)
IMPORT_ROOT.mkdir(parents=True, exist_ok=True)
UPLOAD_SESSION_ROOT.mkdir(parents=True, exist_ok=True)
ARTWORK_ROOT.mkdir(parents=True, exist_ok=True)
DB_PATH.parent.mkdir(parents=True, exist_ok=True)

app = FastAPI(title="Orbit Media API", version="0.1.0")
origins = os.getenv("CORS_ORIGINS", "http://localhost:5173,http://localhost:8081").split(",")
app.add_middleware(CORSMiddleware, allow_origins=origins, allow_methods=["*"], allow_headers=["*"], allow_credentials=True)


class ClosingConnection(sqlite3.Connection):
    def __exit__(self, exc_type, exc_value, traceback):
        try:
            return super().__exit__(exc_type, exc_value, traceback)
        finally:
            self.close()


def connection() -> sqlite3.Connection:
    db = sqlite3.connect(DB_PATH, factory=ClosingConnection)
    db.row_factory = sqlite3.Row
    return db


def initialise() -> None:
    with connection() as db:
        db.execute("""CREATE TABLE IF NOT EXISTS media (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            name TEXT NOT NULL,
            path TEXT NOT NULL UNIQUE,
            kind TEXT NOT NULL,
            size INTEGER NOT NULL,
            mime TEXT,
            created_at TEXT NOT NULL
        )""")
        db.execute("CREATE TABLE IF NOT EXISTS progress (media_id INTEGER PRIMARY KEY, position REAL NOT NULL DEFAULT 0, updated_at TEXT NOT NULL)")
        db.execute("CREATE TABLE IF NOT EXISTS users (id INTEGER PRIMARY KEY AUTOINCREMENT, username TEXT UNIQUE NOT NULL, password_hash TEXT NOT NULL, created_at TEXT NOT NULL)")
        db.execute("CREATE TABLE IF NOT EXISTS refresh_tokens (token TEXT PRIMARY KEY, user_id INTEGER NOT NULL, expires_at TEXT NOT NULL)")
        db.execute("CREATE TABLE IF NOT EXISTS folders (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, parent_id INTEGER, created_at TEXT NOT NULL)")
        db.execute("CREATE TABLE IF NOT EXISTS playlists (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, created_at TEXT NOT NULL)")
        db.execute("CREATE TABLE IF NOT EXISTS playlist_items (playlist_id INTEGER NOT NULL, media_id INTEGER NOT NULL, position INTEGER NOT NULL, PRIMARY KEY(playlist_id, media_id))")
        db.execute("CREATE TABLE IF NOT EXISTS favorites (media_id INTEGER PRIMARY KEY, created_at TEXT NOT NULL)")
        db.execute("CREATE TABLE IF NOT EXISTS audit_events (id INTEGER PRIMARY KEY AUTOINCREMENT, action TEXT NOT NULL, subject TEXT NOT NULL, created_at TEXT NOT NULL)")
        db.execute("CREATE TABLE IF NOT EXISTS upload_sessions (id TEXT PRIMARY KEY, name TEXT NOT NULL, total INTEGER NOT NULL, received INTEGER NOT NULL DEFAULT 0, path TEXT NOT NULL, created_at TEXT NOT NULL)")
        for statement in ("ALTER TABLE media ADD COLUMN title TEXT", "ALTER TABLE media ADD COLUMN artist TEXT", "ALTER TABLE media ADD COLUMN album TEXT", "ALTER TABLE media ADD COLUMN lyrics TEXT", "ALTER TABLE media ADD COLUMN subtitle TEXT", "ALTER TABLE media ADD COLUMN artwork_path TEXT", "ALTER TABLE media ADD COLUMN dominant_color TEXT", "ALTER TABLE media ADD COLUMN checksum TEXT", "ALTER TABLE media ADD COLUMN folder_id INTEGER", "ALTER TABLE media ADD COLUMN media_type TEXT", "ALTER TABLE media ADD COLUMN duration REAL", "ALTER TABLE media ADD COLUMN language TEXT", "ALTER TABLE media ADD COLUMN genre TEXT", "ALTER TABLE media ADD COLUMN description TEXT", "ALTER TABLE media ADD COLUMN release_date TEXT", "ALTER TABLE media ADD COLUMN external_id TEXT", "ALTER TABLE media ADD COLUMN metadata_provider TEXT", "ALTER TABLE media ADD COLUMN metadata_checked_at TEXT", "ALTER TABLE media ADD COLUMN deleted_at TEXT", "ALTER TABLE folders ADD COLUMN deleted_at TEXT", "ALTER TABLE upload_sessions ADD COLUMN folder_id INTEGER", "ALTER TABLE upload_sessions ADD COLUMN drive_upload INTEGER NOT NULL DEFAULT 0"):
            try:
                db.execute(statement)
            except sqlite3.OperationalError:
                pass
        db.execute("UPDATE media SET media_type = kind WHERE media_type IS NULL")
        db.commit()


def require_token(
    request: Request,
    authorization: str | None = Header(default=None),
    token: str | None = Query(default=None),
) -> None:
    candidate = authorization.removeprefix("Bearer ") if authorization else token
    valid_refresh = False
    if candidate and candidate != API_TOKEN:
        with connection() as db:
            valid_refresh = db.execute("SELECT 1 FROM refresh_tokens WHERE token = ? AND expires_at > ?", (candidate, datetime.now(timezone.utc).isoformat())).fetchone() is not None
    if candidate != API_TOKEN and not valid_refresh:
        raise HTTPException(status_code=401, detail="Authentication required")
    path = request.url.path
    is_upload_request = (
        path == "/api/upload"
        or path == "/api/uploads"
        or path.startswith("/api/uploads/")
        or (path == "/api/folders" and request.method == "POST")
    )
    if is_upload_request:
        return
    now = time.time()
    recent = [stamp for stamp in REQUESTS.get(candidate or "anonymous", []) if now - stamp < RATE_WINDOW_SECONDS]
    if len(recent) >= RATE_LIMIT:
        raise HTTPException(status_code=429, detail="Too many requests")
    recent.append(now)
    REQUESTS[candidate or "anonymous"] = recent


def audit(action: str, subject: str) -> None:
    with connection() as db:
        db.execute("INSERT INTO audit_events(action, subject, created_at) VALUES(?, ?, ?)", (action, subject, datetime.now(timezone.utc).isoformat()))
        db.commit()


class MediaUpdate(BaseModel):
    name: str | None = None
    title: str | None = None
    artist: str | None = None
    album: str | None = None
    language: str | None = None
    genre: str | None = None
    description: str | None = None
    release_date: str | None = None
    external_id: str | None = None
    metadata_provider: str | None = None
    lyrics: str | None = None
    subtitle: str | None = None
    folder_id: int | None = None
    media_type: str | None = None


class ProgressUpdate(BaseModel):
    position: float


class PlaylistInput(BaseModel):
    name: str


class PlaylistItemsInput(BaseModel):
    media_ids: list[int]


class FolderInput(BaseModel):
    name: str
    parent_id: int | None = None


class FolderUpdate(BaseModel):
    name: str | None = None
    parent_id: int | None = None


class DriveItemRef(BaseModel):
    type: str
    id: int


class TrashItems(BaseModel):
    items: list[DriveItemRef]


class UserInput(BaseModel):
    username: str
    password: str


class DuplicateCheckInput(BaseModel):
    kind: str = "music"
    filename: str | None = None
    size: int | None = None
    checksum: str | None = None
    title: str | None = None
    artist: str | None = None
    album: str | None = None
    external_id: str | None = None
    release_date: str | None = None
    media_type: str | None = None


def _file_sha256(path: Path) -> str:
    digest_builder = hashlib.sha256()
    with path.open("rb") as media_file:
        for chunk in iter(lambda: media_file.read(1024 * 1024), b""):
            digest_builder.update(chunk)
    return digest_builder.hexdigest()


def _find_duplicate_media(
    db: sqlite3.Connection,
    *,
    kind: str,
    filename: str | None = None,
    size: int | None = None,
    checksum: str | None = None,
    title: str | None = None,
    artist: str | None = None,
    album: str | None = None,
    external_id: str | None = None,
    release_date: str | None = None,
) -> dict[str, Any] | None:
    """Detect an existing non-trashed library item by file checksum, name/size, external ID, or metadata."""
    columns = "id, name, path, kind, size, title, artist, album, release_date, external_id, checksum"
    clean_checksum = (checksum or "").strip().lower()
    if clean_checksum:
        row = db.execute(
            f"SELECT {columns} FROM media WHERE deleted_at IS NULL AND LOWER(checksum) = ? LIMIT 1",
            (clean_checksum,),
        ).fetchone()
        if row:
            existing = dict(row)
            return {
                "match_type": "checksum",
                "reason": f"Exact file duplicate of \"{existing.get('title') or existing['name']}\" ({existing['name']}).",
                "existing": existing,
            }

    safe_name = Path((filename or "").replace("\\", "/")).name.strip()
    if safe_name and size is not None and size > 0:
        row = db.execute(
            f"SELECT {columns} FROM media WHERE deleted_at IS NULL AND LOWER(name) = LOWER(?) AND size = ? LIMIT 1",
            (safe_name, int(size)),
        ).fetchone()
        if row:
            existing = dict(row)
            return {
                "match_type": "file",
                "reason": f"A file with the same name and size already exists ({existing['name']}).",
                "existing": existing,
            }

    clean_external_id = (external_id or "").strip()
    if clean_external_id:
        row = db.execute(
            f"SELECT {columns} FROM media WHERE deleted_at IS NULL AND external_id = ? LIMIT 1",
            (clean_external_id,),
        ).fetchone()
        if row:
            existing = dict(row)
            return {
                "match_type": "external_id",
                "reason": f"This catalog entry already exists in the NAS library as \"{existing.get('title') or existing['name']}\".",
                "existing": existing,
            }

    wanted_title = normalized_text(title)
    wanted_artist = normalized_text(artist)
    wanted_album = normalized_text(album)
    wanted_year = (release_date or "").strip()[:4]
    if wanted_title and kind in {"music", "movie"}:
        candidates = db.execute(
            f"SELECT {columns} FROM media WHERE deleted_at IS NULL AND kind = ?",
            (kind,),
        ).fetchall()
        for row in candidates:
            existing = dict(row)
            if normalized_text(existing.get("title")) != wanted_title:
                continue
            if kind == "music":
                row_artist = normalized_text(existing.get("artist"))
                row_album = normalized_text(existing.get("album"))
                if wanted_artist:
                    matched = row_artist == wanted_artist
                elif wanted_album:
                    matched = row_album == wanted_album
                else:
                    matched = not row_artist
                if matched:
                    label = f"{existing.get('title') or existing['name']}" + (f" by {existing['artist']}" if existing.get("artist") else "")
                    return {
                        "match_type": "metadata",
                        "reason": f"Duplicate song metadata: \"{label}\" already exists ({existing['name']}).",
                        "existing": existing,
                    }
            else:
                row_year = str(existing.get("release_date") or "").strip()[:4]
                if not wanted_year or not row_year or row_year == wanted_year:
                    return {
                        "match_type": "metadata",
                        "reason": f"Duplicate title metadata: \"{existing.get('title') or existing['name']}\" already exists ({existing['name']}).",
                        "existing": existing,
                    }

    return None


def media_kind(path: Path) -> str:
    if path.suffix.lower() in {".mp3", ".flac", ".m4a", ".aac", ".ogg", ".opus", ".wav"}:
        return "music"
    if path.suffix.lower() in {".mp4", ".mkv", ".webm", ".mov", ".avi", ".m4v"}:
        return "movie"
    return "file"


def media_metadata(path: Path) -> dict[str, str | None]:
    metadata: dict[str, str | None] = {"title": path.stem, "artist": None, "album": None, "lyrics": None, "language": None, "genre": None, "description": None, "release_date": None, "external_id": None, "metadata_provider": None, "artwork_path": None, "dominant_color": None, "checksum": None, "duration": "0"}
    ffprobe = shutil.which("ffprobe")
    if ffprobe:
        try:
            result = subprocess.run([ffprobe, "-v", "quiet", "-show_entries", "format=duration:format_tags=title,artist,album,genre,language,date,lyrics,unsyncedlyrics:stream_tags=title,artist,album,genre,language,date,lyrics,unsyncedlyrics", "-of", "default=noprint_wrappers=1", str(path)], capture_output=True, text=True, timeout=8, check=True)
            seen_tags: set[str] = set()
            for line in result.stdout.splitlines():
                key, _, value = line.partition("=")
                key = key.rsplit(":", 1)[-1].lower()
                key = {"date": "release_date", "unsyncedlyrics": "lyrics"}.get(key, key)
                if key in metadata and value and key not in seen_tags:
                    metadata[key] = value
                    seen_tags.add(key)
        except (OSError, subprocess.SubprocessError):
            pass
    digest = _file_sha256(path)
    metadata["checksum"] = digest
    metadata["dominant_color"] = f"#{digest[:6]}"
    if media_kind(path) in {"music", "movie"} and shutil.which("ffmpeg"):
        artwork = ARTWORK_ROOT / f"{digest}.jpg"
        if not artwork.exists():
            try:
                command = ["ffmpeg", "-y", "-i", str(path), "-an", "-vcodec", "mjpeg", "-frames:v", "1"]
                if media_kind(path) == "movie":
                    command[4:4] = ["-ss", "00:00:08"]
                command.append(str(artwork))
                subprocess.run(command, capture_output=True, timeout=15, check=True)
            except (OSError, subprocess.SubprocessError):
                pass
        if artwork.exists():
            metadata["artwork_path"] = artwork.name
            if Image:
                try:
                    pixel = Image.open(artwork).convert("RGB").resize((1, 1)).getpixel((0, 0))
                    metadata["dominant_color"] = "#%02x%02x%02x" % pixel
                except (OSError, ValueError):
                    pass
    return metadata


def request_json(url: str, *, data: bytes | None = None, headers: dict[str, str] | None = None, timeout: int = 8) -> dict[str, Any] | None:
    request_headers = {"User-Agent": METADATA_USER_AGENT, "Accept": "application/json"} | (headers or {})
    request = urllib.request.Request(url, data=data, headers=request_headers, method="POST" if data else "GET")
    try:
        with urllib.request.urlopen(request, timeout=timeout) as response:
            payload = response.read(4 * 1024 * 1024 + 1)
        if len(payload) > 4 * 1024 * 1024:
            return None
        result = json.loads(payload)
        return result if isinstance(result, dict) else None
    except (OSError, ValueError, urllib.error.URLError, urllib.error.HTTPError, TimeoutError):
        return None


def musicbrainz_json(path: str, query: dict[str, str]) -> dict[str, Any] | None:
    global MUSICBRAINZ_LAST_REQUEST
    with MUSICBRAINZ_LOCK:
        wait = 1.05 - (time.monotonic() - MUSICBRAINZ_LAST_REQUEST)
        if wait > 0:
            time.sleep(wait)
        MUSICBRAINZ_LAST_REQUEST = time.monotonic()
        url = f"https://musicbrainz.org/ws/2/{path}?{urllib.parse.urlencode(query)}"
        return request_json(url, timeout=10)


def clean_media_title(path: Path) -> tuple[str, str | None, str | None]:
    stem = path.stem.replace(".", " ").replace("_", " ")
    year_matches = list(re.finditer(r"\b(19\d{2}|20\d{2})\b", stem))
    year_match = year_matches[-1] if year_matches else None
    year = year_match.group(1) if year_match else None
    is_show = bool(re.search(r"\bS\d{1,2}\s*E\d{1,2}\b|\bSeason\s*\d+\b", stem, re.I))
    if year_match:
        stem = stem[:year_match.start()] + " " + stem[year_match.end():]
    stem = re.sub(r"\b(2160p|1080p|720p|480p|4k|8k|hdr10?|dv|uhd|bluray|blu ray|brrip|bdrip|web[- ]?dl|web[- ]?rip|hdtv|dvdrip|x26[45]|h26[45]|hevc|av1|aac\d*|dts|proper|repack|limited)\b", " ", stem, flags=re.I)
    stem = re.sub(r"\bS\d{1,2}\s*E\d{1,2}\b|\bSeason\s*\d+\b|\bEpisode\s*\d+\b", " ", stem, flags=re.I)
    stem = re.sub(r"\[[^]]*\]|\([^)]*\)", " ", stem)
    title = re.sub(r"\s+", " ", stem).strip(" -_")
    return title or path.stem, year, "show" if is_show else None


def normalized_text(value: str | None) -> str:
    return " ".join(re.findall(r"[a-z0-9]+", (value or "").casefold()))


def artist_credit_name(credit: list[Any] | None) -> str | None:
    if not credit:
        return None
    names = [str(item.get("name") or item.get("artist", {}).get("name") or "").strip() for item in credit if isinstance(item, dict)]
    result = "".join(names)
    return result or None


def _clean_music_text(raw: str) -> str:
    text = raw.replace("_", " ").replace(".", " ")
    text = re.sub(r"\[[^]]*\]", " ", text)
    text = re.sub(
        r"\([^)]*(?:kbps|flac|mp3|m4a|aac|wav|hq|hd|audio|video|lyrical|lyrics|official|soundtrack|ost|from\b|isongs|pagalworld|sensongs|naasongs)[^)]*\)",
        " ",
        text,
        flags=re.I,
    )
    text = re.sub(r"\b(?:www\.[a-z0-9.-]+|(?:320|256|192|160|128|96)\s*kbps|flac|hq|audio\s*song|full\s*song|video\s*song|official\s*(?:audio|video)|lyrical)\b", " ", text, flags=re.I)
    text = re.sub(r"^\s*\d{1,3}[\s._-]+(?=[A-Za-z])", "", text)
    text = re.sub(r"\s+", " ", text).strip(" -_")
    return text


def music_query_combinations(
    path: Path,
    metadata: dict[str, str | None],
) -> tuple[list[tuple[str, str | None]], str, str | None]:
    """Generate ordered (title, artist) search combinations including song-only queries."""
    raw_stem = _clean_music_text(path.stem) or path.stem
    raw_title = str(metadata.get("title") or "").strip()
    explicit_artist = str(metadata.get("artist") or "").strip() or None
    has_explicit_title = bool(raw_title and raw_title != path.stem)

    candidates: list[tuple[str, str | None]] = []

    def add_pair(t: str | None, a: str | None = None) -> None:
        clean_t = _clean_music_text(t or "") if t and t == path.stem else re.sub(r"\s+", " ", (t or "")).strip(" -_")
        clean_a = re.sub(r"\s+", " ", (a or "")).strip(" -_") or None
        if not clean_t:
            return
        pair = (clean_t, clean_a)
        if not any(normalized_text(existing_t) == normalized_text(clean_t) and normalized_text(existing_a) == normalized_text(clean_a) for existing_t, existing_a in candidates):
            candidates.append(pair)

    if has_explicit_title:
        add_pair(raw_title, explicit_artist)
        if explicit_artist:
            # Rescues cases where artist tag is wrong, composer-only, or multi-artist.
            add_pair(raw_title, None)

    parts = [p.strip() for p in re.split(r"\s+-\s+", raw_stem) if p.strip()]
    if len(parts) >= 2:
        add_pair(parts[1], parts[0])   # Artist/Album - Song
        add_pair(parts[0], parts[1])   # Song - Artist/Album
        add_pair(" ".join(parts), None)  # Combined Album + Song phrase
        add_pair(parts[1], None)       # Song name only (right half)
        add_pair(parts[0], None)       # Song name only (left half)
    else:
        if not has_explicit_title and explicit_artist:
            add_pair(raw_stem, explicit_artist)
        by_match = re.match(r"^(.+?)\s+by\s+(.+)$", raw_stem, flags=re.I)
        if by_match:
            add_pair(by_match.group(1), by_match.group(2))
            add_pair(by_match.group(1), None)
        add_pair(raw_stem, None)
        words = raw_stem.split()
        if len(words) > 5:
            add_pair(" ".join(words[:5]), None)

    primary_title, primary_artist = candidates[0] if candidates else (raw_stem, explicit_artist)
    return candidates, primary_title, primary_artist


def _score_music_candidate(
    wanted_title: str,
    wanted_artist: str | None,
    cand_title: str | None,
    cand_artist: str | None,
    cand_album: str | None = None,
) -> float:
    norm_cand_title = normalized_text(cand_title)
    if not norm_cand_title:
        return 0.0
    norm_wanted_title = normalized_text(wanted_title)
    title_score = SequenceMatcher(None, norm_wanted_title, norm_cand_title).ratio()
    if cand_album:
        combined_album_title = normalized_text(f"{cand_album} {cand_title}")
        title_score = max(title_score, SequenceMatcher(None, norm_wanted_title, combined_album_title).ratio())

    if wanted_artist:
        norm_wanted_artist = normalized_text(wanted_artist)
        norm_cand_artist = normalized_text(cand_artist)
        norm_cand_album = normalized_text(cand_album)
        artist_score = SequenceMatcher(None, norm_wanted_artist, norm_cand_artist).ratio() if norm_cand_artist else 0.0
        album_score = SequenceMatcher(None, norm_wanted_artist, norm_cand_album).ratio() if norm_cand_album else 0.0
        return title_score * 0.72 + max(artist_score, album_score) * 0.28
    return title_score


def _merge_music_result(primary: dict[str, str | None], fallback: dict[str, str | None]) -> dict[str, str | None]:
    if not primary:
        return dict(fallback)
    merged = dict(primary)
    for key in ("title", "artist", "album", "genre", "language", "release_date", "_artwork_url"):
        if not merged.get(key) and fallback.get(key):
            merged[key] = fallback[key]
    return merged


def acoustid_recording_id(path: Path) -> str | None:
    fpcalc = shutil.which("fpcalc")
    if not ACOUSTID_APP_KEY or not fpcalc or not path.is_file():
        return None
    try:
        result = subprocess.run([fpcalc, "-json", "-length", "120", str(path)], capture_output=True, text=True, timeout=45, check=True)
        fingerprint = json.loads(result.stdout)
        payload = urllib.parse.urlencode({
            "client": ACOUSTID_APP_KEY,
            "duration": str(fingerprint.get("duration", "")),
            "fingerprint": str(fingerprint.get("fingerprint", "")),
            "meta": "recordings+releasegroups",
        }).encode()
        response = request_json("https://api.acoustid.org/v2/lookup", data=payload, timeout=12)
        if not response or response.get("status") != "ok":
            return None
        results = sorted(response.get("results", []), key=lambda item: item.get("score", 0), reverse=True)
        for match in results:
            recordings = match.get("recordings") or []
            if match.get("score", 0) >= 0.65 and recordings and recordings[0].get("id"):
                return str(recordings[0]["id"])
    except (OSError, ValueError, subprocess.SubprocessError):
        return None
    return None


def _musicbrainz_recording_to_result(
    recording: dict[str, Any],
    path: Path,
    metadata: dict[str, str | None],
    *,
    force_match: bool,
) -> dict[str, str | None]:
    result: dict[str, str | None] = {
        "metadata_provider": "musicbrainz",
        "external_id": f"musicbrainz:{recording.get('id')}",
    }
    if force_match or not metadata.get("title") or metadata.get("title") == path.stem:
        result["title"] = recording.get("title")
    if force_match or not metadata.get("artist"):
        result["artist"] = artist_credit_name(recording.get("artist-credit"))
    releases = recording.get("releases") or []
    if releases:
        release = releases[0]
        if force_match or not metadata.get("album"):
            result["album"] = release.get("title")
        result["release_date"] = release.get("date")
        language = (release.get("text-representation") or {}).get("language")
        if not metadata.get("language") and language:
            result["language"] = language
        release_group = release.get("release-group") or {}
        release_group_id = release_group.get("id")
        if release_group_id:
            cover = request_json(f"https://coverartarchive.org/release-group/{release_group_id}", timeout=8)
            images = cover.get("images", []) if cover else []
            front = next((image for image in images if image.get("front")), images[0] if images else None)
            if front:
                result["_artwork_url"] = (front.get("thumbnails") or {}).get("500") or front.get("image")
    if not metadata.get("genre"):
        tags = sorted(recording.get("tags", []), key=lambda tag: tag.get("count", 0), reverse=True)
        if tags:
            result["genre"] = tags[0].get("name")
    return result


def musicbrainz_music_metadata_lookup(
    path: Path,
    metadata: dict[str, str | None],
    *,
    force_match: bool = False,
    allow_text_search: bool = True,
) -> dict[str, str | None]:
    recording_id = acoustid_recording_id(path)
    recording: dict[str, Any] | None = None
    if recording_id:
        response = musicbrainz_json(f"recording/{recording_id}", {"inc": "artists+releases+tags", "fmt": "json"})
        recording = response if response and response.get("id") else None

    if recording is None and allow_text_search:
        combinations, _, _ = music_query_combinations(path, metadata)
        for title_q, artist_q in combinations[:3]:
            terms = f'recording:"{title_q}"' + (f' AND artist:"{artist_q}"' if artist_q else "")
            response = musicbrainz_json("recording/", {"query": terms, "limit": "5", "inc": "artists+releases+tags", "fmt": "json"})
            candidates = response.get("recordings", []) if response else []
            scored: list[tuple[float, dict[str, Any]]] = []
            for candidate in candidates:
                cand_artist = artist_credit_name(candidate.get("artist-credit"))
                cand_releases = candidate.get("releases") or []
                cand_album = cand_releases[0].get("title") if cand_releases else None
                score = _score_music_candidate(title_q, artist_q, candidate.get("title"), cand_artist, cand_album)
                scored.append((score, candidate))
            if scored:
                score, best = max(scored, key=lambda row: row[0])
                threshold = 0.80 if artist_q else 0.86
                if score >= threshold:
                    recording = best
                    break

    if not recording:
        return {}
    return _musicbrainz_recording_to_result(recording, path, metadata, force_match=force_match)


def itunes_music_metadata_lookup(path: Path, metadata: dict[str, str | None]) -> dict[str, str | None]:
    global ITUNES_LAST_REQUEST
    combinations, _, _ = music_query_combinations(path, metadata)
    for title_q, artist_q in combinations[:4]:
        with ITUNES_LOCK:
            wait = 1.1 - (time.monotonic() - ITUNES_LAST_REQUEST)
            if wait > 0:
                time.sleep(wait)
            ITUNES_LAST_REQUEST = time.monotonic()

        term = " ".join(part for part in (artist_q, title_q) if part)
        query = urllib.parse.urlencode({
            "term": term,
            "country": ITUNES_COUNTRY or "US",
            "media": "music",
            "entity": "song",
            "limit": "10",
            "lang": "en_us",
        })
        response = request_json(f"https://itunes.apple.com/search?{query}", timeout=8)
        candidates = response.get("results", []) if response else []
        scored = [
            (
                _score_music_candidate(
                    title_q,
                    artist_q,
                    candidate.get("trackName"),
                    candidate.get("artistName"),
                    candidate.get("collectionName"),
                ),
                candidate,
            )
            for candidate in candidates
            if candidate.get("trackName")
        ]
        if not scored:
            continue
        score, candidate = max(scored, key=lambda row: row[0])
        threshold = 0.80 if artist_q else 0.86
        if score < threshold:
            continue

        artwork = candidate.get("artworkUrl100")
        if artwork:
            artwork = re.sub(r"/\d+x\d+bb\.", "/600x600bb.", artwork)
        release_date = str(candidate.get("releaseDate") or "")[:10] or None
        track_id = candidate.get("trackId")
        return {
            "title": candidate.get("trackName"),
            "artist": candidate.get("artistName"),
            "album": candidate.get("collectionName"),
            "genre": candidate.get("primaryGenreName"),
            "release_date": release_date,
            "external_id": f"itunes:song:{track_id}" if track_id else None,
            "metadata_provider": "itunes",
            "_artwork_url": artwork,
        }
    return {}


def deezer_music_metadata_lookup(path: Path, metadata: dict[str, str | None]) -> dict[str, str | None]:
    combinations, _, _ = music_query_combinations(path, metadata)
    for title_q, artist_q in combinations[:4]:
        q = f'artist:"{artist_q}" track:"{title_q}"' if artist_q else title_q
        query = urllib.parse.urlencode({"q": q, "limit": "10"})
        response = request_json(f"https://api.deezer.com/search/track?{query}", timeout=8)
        candidates = response.get("data", []) if response else []
        if not candidates and artist_q:
            fallback_query = urllib.parse.urlencode({"q": f"{artist_q} {title_q}", "limit": "10"})
            response = request_json(f"https://api.deezer.com/search/track?{fallback_query}", timeout=8)
            candidates = response.get("data", []) if response else []

        scored: list[tuple[float, dict[str, Any]]] = []
        for candidate in candidates:
            cand_title = candidate.get("title") or candidate.get("title_short")
            cand_artist = (candidate.get("artist") or {}).get("name")
            cand_album = (candidate.get("album") or {}).get("title")
            score = _score_music_candidate(title_q, artist_q, cand_title, cand_artist, cand_album)
            scored.append((score, candidate))
        if not scored:
            continue
        score, candidate = max(scored, key=lambda row: row[0])
        threshold = 0.80 if artist_q else 0.86
        if score < threshold:
            continue

        album_obj = candidate.get("album") or {}
        artist_obj = candidate.get("artist") or {}
        artwork = album_obj.get("cover_xl") or album_obj.get("cover_big") or album_obj.get("cover_medium")
        release_date: str | None = None
        genre: str | None = None
        album_id = album_obj.get("id")
        if album_id:
            album_detail = request_json(f"https://api.deezer.com/album/{album_id}", timeout=6)
            if album_detail:
                release_date = album_detail.get("release_date") or None
                genre_data = (album_detail.get("genres") or {}).get("data") or []
                if genre_data and isinstance(genre_data[0], dict):
                    genre = genre_data[0].get("name")
        track_id = candidate.get("id")
        return {
            "title": candidate.get("title"),
            "artist": artist_obj.get("name"),
            "album": album_obj.get("title"),
            "genre": genre,
            "release_date": release_date,
            "external_id": f"deezer:track:{track_id}" if track_id else None,
            "metadata_provider": "deezer",
            "_artwork_url": artwork,
        }
    return {}


def lrclib_lyrics_lookup(title: str | None, artist: str | None, album: str | None = None, duration: str | float | None = None) -> str | None:
    if not title:
        return None
    params: dict[str, str] = {"track_name": title}
    if artist:
        params["artist_name"] = artist
    if album:
        params["album_name"] = album
    try:
        dur_int = int(round(float(duration or 0)))
        if dur_int > 0:
            params["duration"] = str(dur_int)
    except (TypeError, ValueError):
        pass
    response = request_json(f"https://lrclib.net/api/get?{urllib.parse.urlencode(params)}", timeout=4)
    if not response:
        return None
    lyrics = response.get("syncedLyrics") or response.get("plainLyrics")
    return str(lyrics).strip() if lyrics else None


def music_metadata_lookup(path: Path, metadata: dict[str, str | None], *, force_match: bool = False) -> dict[str, str | None]:
    """Cascade across AcoustID, iTunes, Deezer, and MusicBrainz, merging missing fields."""
    # 1. Exact audio fingerprint (when file exists on disk & ACOUSTID_APP_KEY is set)
    result = musicbrainz_music_metadata_lookup(path, metadata, force_match=force_match, allow_text_search=False)

    # 2. iTunes Search API (best fast coverage for regional/soundtrack/global + artwork)
    if not result or not result.get("_artwork_url") or not result.get("genre"):
        itunes_match = itunes_music_metadata_lookup(path, metadata)
        if itunes_match:
            result = _merge_music_result(result, itunes_match)

    # 3. Deezer Public API (automatic fallback if not found in iTunes or missing fields)
    if not result or not result.get("_artwork_url"):
        deezer_match = deezer_music_metadata_lookup(path, metadata)
        if deezer_match:
            result = _merge_music_result(result, deezer_match)

    # 4. MusicBrainz text search (3rd text provider fallback)
    if not result:
        result = musicbrainz_music_metadata_lookup(path, metadata, force_match=force_match, allow_text_search=True)

    # 5. Free LRCLIB synced/plain lyrics when none embedded
    if result and not metadata.get("lyrics") and not result.get("lyrics"):
        resolved_title = result.get("title") or metadata.get("title")
        resolved_artist = result.get("artist") or metadata.get("artist")
        resolved_album = result.get("album") or metadata.get("album")
        lyrics = lrclib_lyrics_lookup(resolved_title, resolved_artist, resolved_album, metadata.get("duration"))
        if lyrics:
            result["lyrics"] = lyrics

    return result


def omdb_request(params: dict[str, str]) -> dict[str, Any] | None:
    if not OMDB_API_KEY:
        return None
    query = {"apikey": OMDB_API_KEY, "r": "json", **params}
    response = request_json(f"https://www.omdbapi.com/?{urllib.parse.urlencode(query)}", timeout=10)
    return response if response and response.get("Response") == "True" else None


def omdb_movie_metadata_lookup(path: Path) -> dict[str, str | None]:
    title, year, detected_type = clean_media_title(path)
    query = {
        "t": title,
        "type": "series" if detected_type == "show" else "movie",
        "plot": "full",
    }
    if year:
        query["y"] = year
    candidate = omdb_request(query)
    if not candidate:
        return {}
    imdb_id = candidate.get("imdbID")
    media_type = "show" if candidate.get("Type") == "series" else "movie"
    released = str(candidate.get("Released") or "")
    try:
        release_date = datetime.strptime(released, "%d %b %Y").date().isoformat()
    except ValueError:
        matched_year = re.search(r"\b(19\d{2}|20\d{2})\b", str(candidate.get("Year") or ""))
        release_date = matched_year.group(1) if matched_year else None
    poster = candidate.get("Poster")
    if poster == "N/A":
        poster = None
    def omdb_value(field: str) -> str | None:
        value = candidate.get(field)
        return str(value) if value and value != "N/A" else None

    return {
        "title": omdb_value("Title"),
        "language": omdb_value("Language"),
        "genre": omdb_value("Genre"),
        "description": omdb_value("Plot"),
        "release_date": release_date,
        "media_type": media_type,
        "external_id": f"omdb:{imdb_id}" if imdb_id else None,
        "metadata_provider": "omdb",
        "_artwork_url": poster,
    }


def itunes_movie_metadata_lookup(path: Path) -> dict[str, str | None]:
    global ITUNES_LAST_REQUEST
    with ITUNES_LOCK:
        wait = 3.1 - (time.monotonic() - ITUNES_LAST_REQUEST)
        if wait > 0:
            time.sleep(wait)
        ITUNES_LAST_REQUEST = time.monotonic()
    title, year, detected_type = clean_media_title(path)
    if detected_type == "show":
        media, entity = "tvShow", "tvSeason"
    else:
        media, entity = "movie", "movie"
    query = urllib.parse.urlencode({"term": title, "country": ITUNES_COUNTRY or "US", "media": media, "entity": entity, "limit": "8", "lang": "en_us"})
    response = request_json(f"https://itunes.apple.com/search?{query}", timeout=8)
    candidates = response.get("results", []) if response else []
    wanted = normalized_text(title)
    scored: list[tuple[float, dict[str, Any]]] = []
    for item in candidates:
        candidate_title = item.get("collectionName") or item.get("trackName")
        score = SequenceMatcher(None, wanted, normalized_text(candidate_title)).ratio()
        date = str(item.get("releaseDate") or "")
        if year and date.startswith(year):
            score = min(1.0, score + 0.08)
        scored.append((score, item))
    if not scored:
        return {}
    score, candidate = max(scored, key=lambda row: row[0])
    if score < 0.82:
        return {}
    artwork = candidate.get("artworkUrl100")
    if artwork:
        artwork = re.sub(r"/\d+x\d+bb\.", "/600x600bb.", artwork)
    return {
        "title": candidate.get("collectionName") or candidate.get("trackName"),
        "genre": candidate.get("primaryGenreName"),
        "description": candidate.get("longDescription") or candidate.get("shortDescription"),
        "release_date": candidate.get("releaseDate"),
        "external_id": f"itunes:{media}:{candidate.get('trackId') or candidate.get('collectionId')}",
        "metadata_provider": "itunes",
        "_artwork_url": artwork,
    }


def movie_metadata_lookup(path: Path) -> dict[str, str | None]:
    if OMDB_API_KEY:
        match = omdb_movie_metadata_lookup(path)
        if match:
            return match
    return itunes_movie_metadata_lookup(path)


def persist_artwork_bytes(content: bytes, checksum: str | None) -> tuple[str | None, str | None]:
    if not checksum:
        return None, None
    try:
        image = Image.open(io.BytesIO(content)).convert("RGB") if Image else None
        if image is None:
            return None, None
        image.thumbnail((1200, 1600))
        output = io.BytesIO()
        image.save(output, format="JPEG", quality=88, optimize=True)
        artwork_path = ARTWORK_ROOT / f"{checksum}.jpg"
        temporary_path = artwork_path.with_suffix(".tmp")
        temporary_path.write_bytes(output.getvalue())
        temporary_path.replace(artwork_path)
        pixel = image.resize((1, 1)).getpixel((0, 0))
        return artwork_path.name, "#%02x%02x%02x" % pixel
    except (OSError, ValueError):
        return None, None


def persist_artwork(url: str | None, checksum: str | None) -> tuple[str | None, str | None]:
    if not url or not checksum:
        return None, None
    parsed = urllib.parse.urlparse(url)
    host = (parsed.hostname or "").lower()
    trusted_host = host in {"coverartarchive.org", "m.media-amazon.com", "images-na.ssl-images-amazon.com", "archive.org"} or host.endswith((".mzstatic.com", ".dzcdn.net"))
    if parsed.scheme not in {"http", "https"} or not trusted_host:
        return None, None
    secure_url = parsed._replace(scheme="https").geturl()
    try:
        with urllib.request.urlopen(urllib.request.Request(secure_url, headers={"User-Agent": METADATA_USER_AGENT}), timeout=12) as response:
            content = response.read(15 * 1024 * 1024 + 1)
        if len(content) > 15 * 1024 * 1024:
            return None, None
        return persist_artwork_bytes(content, checksum)
    except (OSError, ValueError, urllib.error.URLError, urllib.error.HTTPError, TimeoutError):
        return None, None


def enrich_media(path: Path, kind: str, metadata: dict[str, str | None]) -> dict[str, str | None]:
    remote: dict[str, str | None] = {}
    if kind == "music":
        remote = music_metadata_lookup(path, metadata)
    elif kind == "movie":
        remote = movie_metadata_lookup(path)
    artwork_url = remote.pop("_artwork_url", None)
    if artwork_url:
        parsed_artwork = urllib.parse.urlparse(artwork_url)
        if parsed_artwork.scheme == "http":
            artwork_url = parsed_artwork._replace(scheme="https").geturl()
    metadata.update({key: value for key, value in remote.items() if value is not None})
    if metadata.get("metadata_provider"):
        metadata["metadata_checked_at"] = datetime.now(timezone.utc).isoformat()
    if artwork_url:
        artwork_path, dominant_color = persist_artwork(artwork_url, metadata.get("checksum"))
        if artwork_path:
            metadata["artwork_path"] = artwork_path
            metadata["dominant_color"] = dominant_color
    return metadata


def folder_path(db: sqlite3.Connection, folder_id: int | None) -> Path:
    parts: list[str] = []
    current_id = folder_id
    visited: set[int] = set()
    while current_id is not None:
        if current_id in visited:
            raise HTTPException(status_code=400, detail="Folder hierarchy contains a cycle")
        visited.add(current_id)
        row = db.execute("SELECT id, name, parent_id FROM folders WHERE id = ?", (current_id,)).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Folder not found")
        parts.append(row["name"])
        current_id = row["parent_id"]
    return Path(*reversed(parts)) if parts else Path()


def scan_library(*, enrich_external: bool = True) -> int:
    found = 0
    with connection() as db:
        folder_ids = {
            tuple(folder_path(db, row["id"]).parts): row["id"]
            for row in db.execute("SELECT id FROM folders").fetchall()
        }

        def ensure_folder_path(parts: tuple[str, ...]) -> int | None:
            for depth in range(1, len(parts) + 1):
                folder_parts = parts[:depth]
                if folder_parts in folder_ids:
                    continue
                parent_id = folder_ids.get(folder_parts[:-1])
                row = db.execute(
                    "SELECT id FROM folders WHERE parent_id IS ? AND name = ?",
                    (parent_id, folder_parts[-1]),
                ).fetchone()
                if row:
                    folder_ids[folder_parts] = row["id"]
                else:
                    cursor = db.execute(
                        "INSERT INTO folders(name, parent_id, created_at) VALUES(?, ?, ?)",
                        (folder_parts[-1], parent_id, datetime.now(timezone.utc).isoformat()),
                    )
                    folder_ids[folder_parts] = cursor.lastrowid
            return folder_ids.get(parts)

        def index_file(target: Path, relative: Path) -> None:
            nonlocal found
            metadata = media_metadata(target)
            kind = media_kind(target)
            if enrich_external:
                metadata = enrich_media(target, kind, metadata)
            try:
                duration = max(0.0, float(metadata["duration"] or 0))
            except (TypeError, ValueError):
                duration = 0.0
            folder = ensure_folder_path(relative.parent.parts)
            media_type = "movie" if kind == "movie" else kind
            if kind == "movie" and metadata.get("media_type") in {"movie", "show"}:
                media_type = str(metadata["media_type"])
            db.execute("INSERT OR REPLACE INTO media(name, path, kind, size, mime, title, artist, album, lyrics, artwork_path, dominant_color, checksum, folder_id, media_type, duration, language, genre, description, release_date, external_id, metadata_provider, metadata_checked_at, created_at) VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)", (target.name, relative.as_posix(), kind, target.stat().st_size, mimetypes.guess_type(target.name)[0], metadata["title"], metadata["artist"], metadata["album"], metadata.get("lyrics"), metadata["artwork_path"], metadata["dominant_color"], metadata["checksum"], folder, media_type, duration, metadata["language"], metadata["genre"], metadata["description"], metadata["release_date"], metadata["external_id"], metadata["metadata_provider"], metadata.get("metadata_checked_at"), datetime.now(timezone.utc).isoformat()))
            found += 1

        directories = sorted(
            (path for path in IMPORT_ROOT.rglob("*") if path.is_dir()),
            key=lambda path: len(path.relative_to(IMPORT_ROOT).parts),
        )
        for directory in directories:
            ensure_folder_path(directory.relative_to(IMPORT_ROOT).parts)
        media_rows = db.execute("SELECT id, path, folder_id FROM media").fetchall()
        media_root = MEDIA_ROOT.resolve()
        indexed_paths = {Path(row["path"]).as_posix() for row in media_rows}
        for row in media_rows:
            relative = Path(row["path"])
            if relative.is_absolute() or ".." in relative.parts:
                continue
            source = (MEDIA_ROOT / relative).resolve()
            if media_root not in source.parents or not source.is_file():
                continue
            folder_id = ensure_folder_path(relative.parent.parts)
            if folder_id != row["folder_id"]:
                db.execute("UPDATE media SET folder_id = ? WHERE id = ?", (folder_id, row["id"]))
        for source in IMPORT_ROOT.rglob("*"):
            if not source.is_file():
                continue
            relative = source.relative_to(IMPORT_ROOT)
            target = MEDIA_ROOT / relative
            target.parent.mkdir(parents=True, exist_ok=True)
            shutil.move(str(source), str(target))
            index_file(target, relative)
            indexed_paths.add(relative.as_posix())
        for target in MEDIA_ROOT.rglob("*"):
            if not target.is_file():
                continue
            resolved = target.resolve()
            if media_root not in resolved.parents:
                continue
            relative = target.relative_to(MEDIA_ROOT)
            if relative.as_posix() in indexed_paths:
                continue
            index_file(target, relative)
            indexed_paths.add(relative.as_posix())
        db.commit()
    return found


@app.on_event("startup")
def startup() -> None:
    initialise()
    scan_library()
    system_metrics.start()


@app.on_event("shutdown")
def shutdown() -> None:
    system_metrics.stop()


@app.get("/health")
def health() -> dict[str, str]:
    return {"status": "ok", "service": "orbit-api"}


@app.post("/api/auth/register")
def register(user: UserInput) -> dict[str, str]:
    password_hash = hashlib.pbkdf2_hmac("sha256", user.password.encode(), user.username.encode(), 120_000).hex()
    try:
        with connection() as db:
            db.execute("INSERT INTO users(username, password_hash, created_at) VALUES(?, ?, ?)", (user.username, password_hash, datetime.now(timezone.utc).isoformat()))
            db.commit()
    except sqlite3.IntegrityError as error:
        raise HTTPException(status_code=409, detail="Username already exists") from error
    return {"username": user.username}


@app.post("/api/auth/login")
def login(user: UserInput) -> dict[str, str]:
    password_hash = hashlib.pbkdf2_hmac("sha256", user.password.encode(), user.username.encode(), 120_000).hex()
    with connection() as db:
        row = db.execute("SELECT id FROM users WHERE username = ? AND password_hash = ?", (user.username, password_hash)).fetchone()
        if not row:
            raise HTTPException(status_code=401, detail="Invalid credentials")
        token = secrets.token_urlsafe(32)
        expires = (datetime.now(timezone.utc) + timedelta(days=365)).isoformat()
        db.execute("INSERT INTO refresh_tokens(token, user_id, expires_at) VALUES(?, ?, ?)", (token, row["id"], expires))
        db.commit()
    return {"access_token": token, "token_type": "bearer"}


@app.get("/api/library")
def library(kind: str | None = None, _: None = Depends(require_token)) -> list[dict[str, Any]]:
    with connection() as db:
        if kind == "show":
            rows = db.execute("SELECT * FROM media WHERE deleted_at IS NULL AND kind = 'movie' AND media_type = 'show' ORDER BY created_at DESC").fetchall()
        elif kind == "movie":
            rows = db.execute("SELECT * FROM media WHERE deleted_at IS NULL AND kind = 'movie' AND COALESCE(media_type, 'movie') != 'show' ORDER BY created_at DESC").fetchall()
        elif kind:
            rows = db.execute("SELECT * FROM media WHERE deleted_at IS NULL AND kind = ? ORDER BY created_at DESC", (kind,)).fetchall()
        else:
            rows = db.execute("SELECT * FROM media WHERE deleted_at IS NULL ORDER BY created_at DESC").fetchall()
    return [dict(row) | {"stream_url": f"/api/media/{row['id']}", "artwork_url": f"/api/artwork/{row['id']}"} for row in rows]


@app.get("/api/search")
def search(q: str, _: None = Depends(require_token)) -> list[dict[str, Any]]:
    pattern = f"%{q}%"
    with connection() as db:
        rows = db.execute("SELECT * FROM media WHERE deleted_at IS NULL AND (name LIKE ? OR title LIKE ? OR artist LIKE ? OR album LIKE ? OR language LIKE ? OR genre LIKE ? OR description LIKE ?) ORDER BY created_at DESC", (pattern, pattern, pattern, pattern, pattern, pattern, pattern)).fetchall()
    return [dict(row) for row in rows]


@app.get("/api/metadata/lookup")
def lookup_upload_metadata(
    filename: str,
    kind: str,
    title: str | None = Query(default=None),
    artist: str | None = Query(default=None),
    size: int | None = Query(default=None),
    checksum: str | None = Query(default=None),
    _: None = Depends(require_token),
) -> dict[str, Any]:
    if kind not in {"music", "movie"}:
        raise HTTPException(status_code=400, detail="Metadata lookup supports music or movie files")
    safe_name = Path(filename.replace("\\", "/")).name
    if not safe_name or safe_name in {".", ".."}:
        raise HTTPException(status_code=400, detail="A file name is required")
    source = Path(safe_name)
    if kind == "music":
        metadata: dict[str, str | None] = {
            "title": title.strip() if title and title.strip() else source.stem,
            "artist": artist.strip() if artist and artist.strip() else None,
            "album": None, "lyrics": None, "language": None, "genre": None, "description": None,
            "release_date": None, "external_id": None, "metadata_provider": None,
            "artwork_path": None, "dominant_color": None, "checksum": None, "duration": None,
        }
        remote = music_metadata_lookup(source, metadata, force_match=True)
    else:
        parsed_title, _, detected_type = clean_media_title(source)
        metadata = {
            "title": title.strip() if title and title.strip() else parsed_title,
            "artist": None, "album": None, "language": None,
            "genre": None, "description": None, "release_date": None,
            "external_id": None, "metadata_provider": None, "artwork_path": None,
            "dominant_color": None, "checksum": None, "duration": None,
            "media_type": detected_type or "movie",
        }
        remote = movie_metadata_lookup(source)
    artwork_url = remote.pop("_artwork_url", None)
    if artwork_url:
        parsed_artwork = urllib.parse.urlparse(artwork_url)
        if parsed_artwork.scheme == "http":
            artwork_url = parsed_artwork._replace(scheme="https").geturl()
    metadata.update({key: value for key, value in remote.items() if value is not None})
    metadata["artwork_url"] = artwork_url
    metadata["matched"] = bool(metadata.get("metadata_provider"))
    with connection() as db:
        dup = _find_duplicate_media(
            db,
            kind=kind,
            filename=safe_name,
            size=size,
            checksum=checksum,
            title=metadata.get("title"),
            artist=metadata.get("artist"),
            album=metadata.get("album"),
            external_id=metadata.get("external_id"),
            release_date=metadata.get("release_date"),
        )
    metadata["duplicate"] = bool(dup)
    metadata["duplicate_match"] = dup
    return metadata


@app.post("/api/uploads/check-duplicate")
def check_upload_duplicate(payload: DuplicateCheckInput, _: None = Depends(require_token)) -> dict[str, Any]:
    with connection() as db:
        match = _find_duplicate_media(
            db,
            kind=payload.kind,
            filename=payload.filename,
            size=payload.size,
            checksum=payload.checksum,
            title=payload.title,
            artist=payload.artist,
            album=payload.album,
            external_id=payload.external_id,
            release_date=payload.release_date,
        )
    if not match:
        return {"duplicate": False, "match_type": None, "reason": None, "existing": None}
    return {"duplicate": True, **match}


@app.get("/api/artwork/{media_id}")
def artwork(media_id: int, _: None = Depends(require_token)) -> FileResponse:
    with connection() as db:
        row = db.execute("SELECT artwork_path FROM media WHERE id = ?", (media_id,)).fetchone()
    if not row or not row["artwork_path"]:
        raise HTTPException(status_code=404, detail="Artwork not found")
    path = ARTWORK_ROOT / row["artwork_path"]
    if not path.is_file():
        raise HTTPException(status_code=404, detail="Artwork not found")
    return FileResponse(path, media_type="image/jpeg")


@app.get("/api/thumbnails/{media_id}")
def media_thumbnail(media_id: int, _: None = Depends(require_token)) -> FileResponse:
    with connection() as db:
        row = db.execute("SELECT path, mime, checksum FROM media WHERE id = ? AND deleted_at IS NULL", (media_id,)).fetchone()
    if not row:
        raise HTTPException(status_code=404, detail="Media not found")
    path = (MEDIA_ROOT / row["path"]).resolve()
    if MEDIA_ROOT.resolve() not in path.parents or not path.is_file():
        raise HTTPException(status_code=404, detail="Media file not found")
    is_pdf = (row["mime"] or "") == "application/pdf" or path.suffix.lower() == ".pdf"
    if not (row["mime"] or "").startswith("image/") and not is_pdf:
        raise HTTPException(status_code=415, detail="Thumbnails are only available for images and PDFs")

    cache_key = hashlib.sha256(
        f"{media_id}:{row['checksum'] or ''}:{path.stat().st_mtime_ns}:{path.stat().st_size}".encode()
    ).hexdigest()
    thumbnail_path = ARTWORK_ROOT / f"{cache_key}-thumbnail.jpg"
    if not thumbnail_path.is_file():
        try:
            output = io.BytesIO()
            if is_pdf:
                import pymupdf

                with pymupdf.open(path) as document:
                    if document.page_count == 0:
                        raise ValueError("PDF has no pages")
                    pixmap = document[0].get_pixmap(matrix=pymupdf.Matrix(0.7, 0.7), alpha=False)
                    page_image = pixmap.pil_image()
                    page_image.thumbnail((384, 384))
                    page_image.save(output, format="JPEG", quality=82, optimize=True)
            else:
                if Image is None:
                    return FileResponse(path, media_type=row["mime"])
                with Image.open(path) as image:
                    image.thumbnail((384, 384))
                    rgba = image.convert("RGBA")
                    thumbnail = Image.new("RGB", rgba.size, "white")
                    thumbnail.paste(rgba, mask=rgba.getchannel("A"))
                    thumbnail.save(output, format="JPEG", quality=82, optimize=True)
        except (OSError, ValueError, ImportError) as error:
            raise HTTPException(status_code=422, detail="Could not generate file thumbnail") from error
        descriptor, temporary_name = tempfile.mkstemp(prefix=".thumbnail-", suffix=".tmp", dir=ARTWORK_ROOT)
        temporary_path = Path(temporary_name)
        try:
            with os.fdopen(descriptor, "wb") as output_file:
                output_file.write(output.getvalue())
            os.replace(temporary_path, thumbnail_path)
        finally:
            temporary_path.unlink(missing_ok=True)
    return FileResponse(thumbnail_path, media_type="image/jpeg", headers={"Cache-Control": "private, max-age=86400"})


@app.get("/api/media/{media_id}/subtitles")
def subtitles(media_id: int, _: None = Depends(require_token)) -> list[dict[str, str]]:
    with connection() as db:
        row = db.execute("SELECT path FROM media WHERE id = ?", (media_id,)).fetchone()
    if not row:
        raise HTTPException(status_code=404, detail="Media not found")
    source = MEDIA_ROOT / row["path"]
    return [{"language": sidecar.stem.rsplit(".", 1)[-1], "url": f"/api/subtitles/{media_id}/{sidecar.name}"} for sidecar in source.parent.glob(f"{source.stem}.*.srt")]


@app.get("/api/subtitles/{media_id}/{filename}")
def subtitle_file(media_id: int, filename: str, _: None = Depends(require_token)) -> FileResponse:
    with connection() as db:
        row = db.execute("SELECT path FROM media WHERE id = ?", (media_id,)).fetchone()
    if not row:
        raise HTTPException(status_code=404, detail="Media not found")
    source = (MEDIA_ROOT / row["path"]).resolve()
    subtitle = (source.parent / Path(filename).name).resolve()
    if MEDIA_ROOT.resolve() not in subtitle.parents or not subtitle.is_file():
        raise HTTPException(status_code=404, detail="Subtitle not found")
    return FileResponse(subtitle, media_type="text/plain")


@app.post("/api/scan")
def scan(_: None = Depends(require_token)) -> dict[str, int]:
    return {"imported": scan_library()}


@app.get("/api/folders")
def folders(_: None = Depends(require_token)) -> list[dict[str, Any]]:
    with connection() as db:
        return [dict(row) for row in db.execute("SELECT * FROM folders WHERE deleted_at IS NULL ORDER BY name").fetchall()]


@app.get("/api/folders/{folder_id}/download")
def download_folder(folder_id: int, _: None = Depends(require_token)) -> FileResponse:
    with connection() as db:
        folder = db.execute("SELECT * FROM folders WHERE id = ? AND deleted_at IS NULL", (folder_id,)).fetchone()
        if not folder:
            raise HTTPException(status_code=404, detail="Folder not found")
        base_path = folder_path(db, folder_id)
        folder_ids = [folder_id]
        for parent_id in folder_ids:
            folder_ids.extend(row["id"] for row in db.execute("SELECT id FROM folders WHERE parent_id = ? AND deleted_at IS NULL", (parent_id,)).fetchall())
        placeholders = ",".join("?" for _ in folder_ids)
        media_rows = db.execute(f"SELECT path FROM media WHERE deleted_at IS NULL AND folder_id IN ({placeholders})", folder_ids).fetchall()
        child_folders = db.execute(f"SELECT id FROM folders WHERE deleted_at IS NULL AND id IN ({placeholders})", folder_ids).fetchall()
        folder_paths = [folder_path(db, row["id"]) for row in child_folders]

    cache_dir = DATA_ROOT / "download-cache"
    cache_dir.mkdir(parents=True, exist_ok=True)
    safe_name = re.sub(r"[^A-Za-z0-9._ -]", "_", folder["name"]).strip() or "folder"
    temporary = tempfile.NamedTemporaryFile(prefix="drive-", suffix=".zip", dir=cache_dir, delete=False)
    archive_path = Path(temporary.name)
    temporary.close()
    media_root = MEDIA_ROOT.resolve()
    with zipfile.ZipFile(archive_path, "w", compression=zipfile.ZIP_DEFLATED) as archive:
        archive.writestr(f"{safe_name}/", "")
        for relative_folder in folder_paths:
            archive.writestr(f"{safe_name}/{relative_folder.relative_to(base_path).as_posix().strip('/')}/", "")
        for row in media_rows:
            relative = Path(row["path"])
            if relative.is_absolute() or ".." in relative.parts or relative.parts[:len(base_path.parts)] != base_path.parts:
                continue
            source = (MEDIA_ROOT / relative).resolve()
            if media_root not in source.parents or not source.is_file():
                continue
            archive_name = Path(safe_name) / relative.relative_to(base_path)
            archive.write(source, archive_name.as_posix())
    return FileResponse(
        archive_path,
        media_type="application/zip",
        filename=f"{safe_name}.zip",
        background=BackgroundTask(archive_path.unlink, missing_ok=True),
    )


@app.post("/api/folders")
def create_folder(folder: FolderInput, _: None = Depends(require_token)) -> dict[str, Any]:
    safe_name = Path(folder.name.strip().replace("\\", "/")).name
    if not safe_name or safe_name in {".", ".."}:
        raise HTTPException(status_code=400, detail="Folder name is required")
    with connection() as db:
        if folder.parent_id is not None and not db.execute("SELECT 1 FROM folders WHERE id = ? AND deleted_at IS NULL", (folder.parent_id,)).fetchone():
            raise HTTPException(status_code=404, detail="Parent folder not found")
        parent_path = folder_path(db, folder.parent_id)
        if db.execute("SELECT 1 FROM folders WHERE parent_id IS ? AND name = ? LIMIT 1", (folder.parent_id, safe_name)).fetchone():
            raise HTTPException(status_code=409, detail="A folder with that name already exists")
        cursor = db.execute("INSERT INTO folders(name, parent_id, created_at) VALUES(?, ?, ?)", (safe_name, folder.parent_id, datetime.now(timezone.utc).isoformat()))
        db.commit()
        (IMPORT_ROOT / parent_path / safe_name).mkdir(parents=True, exist_ok=True)
        result = db.execute("SELECT * FROM folders WHERE id = ?", (cursor.lastrowid,)).fetchone()
    audit("folder.create", safe_name)
    return dict(result)


@app.patch("/api/folders/{folder_id}")
def update_folder(folder_id: int, update: FolderUpdate, _: None = Depends(require_token)) -> dict[str, Any]:
    changes = update.model_dump(exclude_unset=True)
    if not changes:
        raise HTTPException(status_code=400, detail="No changes supplied")
    with connection() as db:
        folder = db.execute("SELECT * FROM folders WHERE id = ? AND deleted_at IS NULL", (folder_id,)).fetchone()
        if not folder:
            raise HTTPException(status_code=404, detail="Folder not found")
        safe_name = Path(str(changes.get("name", folder["name"])).strip().replace("\\", "/")).name
        if not safe_name or safe_name in {".", ".."}:
            raise HTTPException(status_code=400, detail="Folder name is required")
        new_parent = changes.get("parent_id", folder["parent_id"])
        if new_parent is not None and not db.execute("SELECT 1 FROM folders WHERE id = ? AND deleted_at IS NULL", (new_parent,)).fetchone():
            raise HTTPException(status_code=404, detail="Destination folder not found")
        old_path = folder_path(db, folder_id)
        new_parent_path = folder_path(db, new_parent)
        if old_path == new_parent_path or old_path in new_parent_path.parents:
            raise HTTPException(status_code=400, detail="A folder cannot be moved inside itself")
        new_path = new_parent_path / safe_name
        if new_path != old_path:
            if db.execute("SELECT 1 FROM folders WHERE parent_id IS ? AND name = ? AND id != ? LIMIT 1", (new_parent, safe_name, folder_id)).fetchone():
                raise HTTPException(status_code=409, detail="A folder with that name already exists in the destination")
            moves = [(MEDIA_ROOT / old_path, MEDIA_ROOT / new_path), (IMPORT_ROOT / old_path, IMPORT_ROOT / new_path)]
            for source, target in moves:
                if source.exists() and target.exists() and source.resolve() != target.resolve():
                    raise HTTPException(status_code=409, detail="A folder with that name already exists in the destination")
            for source, target in moves:
                if source.exists() and source.resolve() != target.resolve():
                    target.parent.mkdir(parents=True, exist_ok=True)
                    source.rename(target)
            old_prefix = old_path.as_posix()
            new_prefix = new_path.as_posix()
            matching = db.execute(
                "SELECT id, path FROM media WHERE path = ? OR substr(path, 1, ?) = ?",
                (old_prefix, len(old_prefix) + 1, f"{old_prefix}/"),
            ).fetchall()
            for media in matching:
                db.execute("UPDATE media SET path = ? WHERE id = ?", (new_prefix + media["path"][len(old_prefix):], media["id"]))
        changes["name"] = safe_name
        changes["parent_id"] = new_parent
        assignments = ", ".join(f"{key} = ?" for key in changes)
        db.execute(f"UPDATE folders SET {assignments} WHERE id = ?", (*changes.values(), folder_id))
        db.commit()
        result = db.execute("SELECT * FROM folders WHERE id = ?", (folder_id,)).fetchone()
    audit("folder.update", result["name"])
    return dict(result)


@app.delete("/api/folders/{folder_id}")
def delete_folder(folder_id: int, _: None = Depends(require_token)) -> dict[str, int]:
    with connection() as db:
        folder = db.execute("SELECT * FROM folders WHERE id = ? AND deleted_at IS NULL", (folder_id,)).fetchone()
        if not folder:
            raise HTTPException(status_code=404, detail="Folder not found")
        descendants = [folder_id]
        for parent_id in descendants:
            descendants.extend(row["id"] for row in db.execute("SELECT id FROM folders WHERE parent_id = ? AND deleted_at IS NULL", (parent_id,)).fetchall())
        deleted_at = datetime.now(timezone.utc).isoformat()
        placeholders = ",".join("?" for _ in descendants)
        db.execute(f"UPDATE folders SET deleted_at = ? WHERE id IN ({placeholders})", (deleted_at, *descendants))
        db.execute(f"UPDATE media SET deleted_at = ? WHERE folder_id IN ({placeholders}) AND deleted_at IS NULL", (deleted_at, *descendants))
        db.commit()
    audit("folder.trash", folder["name"])
    return {"deleted": folder_id}


@app.get("/api/trash")
def list_trash(_: None = Depends(require_token)) -> list[dict[str, Any]]:
    with connection() as db:
        deleted_folders = db.execute(
            """SELECT f.* FROM folders f
            LEFT JOIN folders p ON p.id = f.parent_id
            WHERE f.deleted_at IS NOT NULL AND (f.parent_id IS NULL OR p.deleted_at IS NULL)
            ORDER BY f.deleted_at DESC"""
        ).fetchall()
        deleted_files = db.execute(
            """SELECT m.* FROM media m
            LEFT JOIN folders f ON f.id = m.folder_id
            WHERE m.deleted_at IS NOT NULL AND (m.folder_id IS NULL OR f.deleted_at IS NULL)
            ORDER BY m.deleted_at DESC"""
        ).fetchall()
    return [
        *[dict(row) | {"type": "folder"} for row in deleted_folders],
        *[dict(row) | {"type": "file"} for row in deleted_files],
    ]


def _trash_folder_tree(db: sqlite3.Connection, folder_id: int) -> list[int]:
    folder_ids = [folder_id]
    for parent_id in folder_ids:
        folder_ids.extend(
            row["id"] for row in db.execute(
                "SELECT id FROM folders WHERE parent_id = ?", (parent_id,)
            ).fetchall()
        )
    return folder_ids


@app.post("/api/trash/restore")
def restore_trash(items: TrashItems, _: None = Depends(require_token)) -> dict[str, int]:
    restored = 0
    audit_events: list[tuple[str, str]] = []
    with connection() as db:
        for item in items.items:
            restored_item = False
            if item.type == "folder":
                row = db.execute("SELECT name FROM folders WHERE id = ? AND deleted_at IS NOT NULL", (item.id,)).fetchone()
                if not row:
                    continue
                folder_ids = _trash_folder_tree(db, item.id)
                placeholders = ",".join("?" for _ in folder_ids)
                db.execute(f"UPDATE folders SET deleted_at = NULL WHERE id IN ({placeholders})", folder_ids)
                db.execute(f"UPDATE media SET deleted_at = NULL WHERE folder_id IN ({placeholders})", folder_ids)
                audit_events.append(("folder.restore", row["name"]))
                restored_item = True
            elif item.type == "file":
                row = db.execute("SELECT name FROM media WHERE id = ? AND deleted_at IS NOT NULL", (item.id,)).fetchone()
                if row:
                    db.execute("UPDATE media SET deleted_at = NULL WHERE id = ?", (item.id,))
                    audit_events.append(("media.restore", row["name"]))
                    restored_item = True
            else:
                raise HTTPException(status_code=400, detail="Trash item type must be file or folder")
            if restored_item:
                restored += 1
        db.commit()
    for action, subject in audit_events:
        audit(action, subject)
    return {"restored": restored}


def _permanently_remove_media(db: sqlite3.Connection, rows: list[sqlite3.Row]) -> int:
    removed = 0
    for row in rows:
        relative = Path(row["path"])
        if not relative.is_absolute() and ".." not in relative.parts:
            path = (MEDIA_ROOT / relative).resolve()
            if MEDIA_ROOT.resolve() in path.parents and path.is_file():
                path.unlink()
        db.execute("DELETE FROM playlist_items WHERE media_id = ?", (row["id"],))
        db.execute("DELETE FROM favorites WHERE media_id = ?", (row["id"],))
        db.execute("DELETE FROM progress WHERE media_id = ?", (row["id"],))
        db.execute("DELETE FROM media WHERE id = ?", (row["id"],))
        removed += 1
    return removed


def _remove_folder_storage(folder_path_value: Path) -> None:
    for root in (MEDIA_ROOT.resolve(), IMPORT_ROOT.resolve()):
        target = (root / folder_path_value).resolve()
        if root in target.parents and target.is_dir():
            shutil.rmtree(target)


@app.post("/api/trash/permanent")
def permanently_delete_trash(items: TrashItems, _: None = Depends(require_token)) -> dict[str, int]:
    removed_files = 0
    removed_folders = 0
    audit_events: list[tuple[str, str]] = []
    with connection() as db:
        for item in items.items:
            if item.type == "file":
                rows = db.execute("SELECT * FROM media WHERE id = ? AND deleted_at IS NOT NULL", (item.id,)).fetchall()
                removed_files += _permanently_remove_media(db, rows)
                if rows:
                    audit_events.append(("media.purge", rows[0]["name"]))
            elif item.type == "folder":
                row = db.execute("SELECT name FROM folders WHERE id = ? AND deleted_at IS NOT NULL", (item.id,)).fetchone()
                if not row:
                    continue
                relative_path = folder_path(db, item.id)
                folder_ids = _trash_folder_tree(db, item.id)
                placeholders = ",".join("?" for _ in folder_ids)
                media_rows = db.execute(f"SELECT * FROM media WHERE folder_id IN ({placeholders})", folder_ids).fetchall()
                removed_files += _permanently_remove_media(db, media_rows)
                db.execute(f"DELETE FROM folders WHERE id IN ({placeholders})", folder_ids)
                _remove_folder_storage(relative_path)
                audit_events.append(("folder.purge", row["name"]))
                removed_folders += 1
            else:
                raise HTTPException(status_code=400, detail="Trash item type must be file or folder")
        db.commit()
    for action, subject in audit_events:
        audit(action, subject)
    return {"files": removed_files, "folders": removed_folders}


@app.delete("/api/trash")
def empty_trash(_: None = Depends(require_token)) -> dict[str, int]:
    audit_events: list[tuple[str, str]] = []
    with connection() as db:
        folders = db.execute("SELECT id, name FROM folders WHERE deleted_at IS NOT NULL AND (parent_id IS NULL OR parent_id NOT IN (SELECT id FROM folders WHERE deleted_at IS NOT NULL))").fetchall()
        files = db.execute("SELECT * FROM media WHERE deleted_at IS NOT NULL AND (folder_id IS NULL OR folder_id NOT IN (SELECT id FROM folders WHERE deleted_at IS NOT NULL))").fetchall()
        removed_files = _permanently_remove_media(db, files)
        removed_folders = 0
        for folder in folders:
            relative_path = folder_path(db, folder["id"])
            folder_ids = _trash_folder_tree(db, folder["id"])
            placeholders = ",".join("?" for _ in folder_ids)
            media_rows = db.execute(f"SELECT * FROM media WHERE folder_id IN ({placeholders})", folder_ids).fetchall()
            removed_files += _permanently_remove_media(db, media_rows)
            db.execute(f"DELETE FROM folders WHERE id IN ({placeholders})", folder_ids)
            _remove_folder_storage(relative_path)
            removed_folders += 1
            audit_events.append(("folder.purge", folder["name"]))
        db.commit()
    for action, subject in audit_events:
        audit(action, subject)
    audit("trash.empty", str(removed_files + removed_folders))
    return {"files": removed_files, "folders": removed_folders}


@app.get("/api/playlists")
def playlists(_: None = Depends(require_token)) -> list[dict[str, Any]]:
    with connection() as db:
        return [dict(row) for row in db.execute("SELECT p.*, COUNT(i.media_id) AS items FROM playlists p LEFT JOIN playlist_items i ON p.id = i.playlist_id GROUP BY p.id ORDER BY p.name").fetchall()]


@app.get("/api/playlists/{playlist_id}")
def playlist_detail(playlist_id: int, _: None = Depends(require_token)) -> dict[str, Any]:
    with connection() as db:
        playlist = db.execute("SELECT * FROM playlists WHERE id = ?", (playlist_id,)).fetchone()
        if not playlist:
            raise HTTPException(status_code=404, detail="Playlist not found")
        tracks = db.execute("SELECT m.* FROM media m JOIN playlist_items i ON i.media_id = m.id WHERE i.playlist_id = ? ORDER BY i.position, m.title", (playlist_id,)).fetchall()
    return {"id": playlist["id"], "name": playlist["name"], "items": [dict(row) for row in tracks]}


@app.post("/api/playlists")
def create_playlist(playlist: PlaylistInput, _: None = Depends(require_token)) -> dict[str, Any]:
    name = playlist.name.strip()
    if not name:
        raise HTTPException(status_code=400, detail="Playlist name is required")
    with connection() as db:
        cursor = db.execute("INSERT INTO playlists(name, created_at) VALUES(?, ?)", (name, datetime.now(timezone.utc).isoformat()))
        db.commit()
    audit("playlist.create", name)
    return {"id": cursor.lastrowid, "name": name}


@app.patch("/api/playlists/{playlist_id}")
def rename_playlist(playlist_id: int, playlist: PlaylistInput, _: None = Depends(require_token)) -> dict[str, Any]:
    name = playlist.name.strip()
    if not name:
        raise HTTPException(status_code=400, detail="Playlist name is required")
    with connection() as db:
        cursor = db.execute("UPDATE playlists SET name = ? WHERE id = ?", (name, playlist_id))
        if cursor.rowcount == 0:
            raise HTTPException(status_code=404, detail="Playlist not found")
        db.commit()
    audit("playlist.rename", name)
    return {"id": playlist_id, "name": name}


@app.delete("/api/playlists/{playlist_id}")
def delete_playlist(playlist_id: int, _: None = Depends(require_token)) -> dict[str, int]:
    with connection() as db:
        playlist = db.execute("SELECT name FROM playlists WHERE id = ?", (playlist_id,)).fetchone()
        if not playlist:
            raise HTTPException(status_code=404, detail="Playlist not found")
        db.execute("DELETE FROM playlist_items WHERE playlist_id = ?", (playlist_id,))
        db.execute("DELETE FROM playlists WHERE id = ?", (playlist_id,))
        db.commit()
    audit("playlist.delete", playlist["name"])
    return {"deleted": playlist_id}


@app.put("/api/playlists/{playlist_id}/items")
def set_playlist_items(playlist_id: int, payload: PlaylistItemsInput, _: None = Depends(require_token)) -> dict[str, Any]:
    media_ids = list(dict.fromkeys(payload.media_ids))
    with connection() as db:
        playlist = db.execute("SELECT name FROM playlists WHERE id = ?", (playlist_id,)).fetchone()
        if not playlist:
            raise HTTPException(status_code=404, detail="Playlist not found")
        valid = {row["id"] for row in db.execute("SELECT id FROM media WHERE id IN ({}) AND kind = 'music'".format(",".join("?" for _ in media_ids) or "NULL"), media_ids).fetchall()} if media_ids else set()
        if len(valid) != len(media_ids):
            raise HTTPException(status_code=400, detail="Playlists can contain music items only")
        db.execute("DELETE FROM playlist_items WHERE playlist_id = ?", (playlist_id,))
        db.executemany("INSERT INTO playlist_items(playlist_id, media_id, position) VALUES(?, ?, ?)", [(playlist_id, media_id, index) for index, media_id in enumerate(media_ids)])
        db.commit()
    audit("playlist.update", playlist["name"])
    return {"id": playlist_id, "items": len(media_ids)}


@app.post("/api/favorites/{media_id}")
def favorite(media_id: int, _: None = Depends(require_token)) -> dict[str, int]:
    with connection() as db:
        db.execute("INSERT OR IGNORE INTO favorites(media_id, created_at) VALUES(?, ?)", (media_id, datetime.now(timezone.utc).isoformat()))
        db.commit()
    return {"media_id": media_id}


@app.delete("/api/favorites/{media_id}")
def unfavorite(media_id: int, _: None = Depends(require_token)) -> dict[str, int]:
    with connection() as db:
        db.execute("DELETE FROM favorites WHERE media_id = ?", (media_id,))
        db.commit()
    return {"media_id": media_id}


@app.get("/api/favorites")
def favorites(_: None = Depends(require_token)) -> list[dict[str, Any]]:
    with connection() as db:
        return [dict(row) for row in db.execute("SELECT m.* FROM media m JOIN favorites f ON f.media_id = m.id WHERE m.deleted_at IS NULL ORDER BY f.created_at DESC").fetchall()]


def _apply_confirmed_metadata(
    relative_path: Path,
    safe_name: str,
    *,
    title: str | None = None,
    artist: str | None = None,
    album: str | None = None,
    language: str | None = None,
    genre: str | None = None,
    description: str | None = None,
    release_date: str | None = None,
    media_type: str | None = None,
    external_id: str | None = None,
    metadata_provider: str | None = None,
    edited_fields: str = "[]",
    artwork: UploadFile | None = None,
    artwork_url: str | None = None,
) -> None:
    """Persist user-confirmed metadata and artwork onto the indexed media row."""
    with connection() as db:
        row = db.execute("SELECT id, checksum FROM media WHERE path = ?", (relative_path.as_posix(),)).fetchone()
        if not row:
            return
        changes: dict[str, Any] = {}
        try:
            edited = {value for value in json.loads(edited_fields) if isinstance(value, str)}
        except (TypeError, ValueError):
            edited = set()
        provider_match = bool(metadata_provider and metadata_provider.strip() and metadata_provider != "manual")
        for key, value in (("title", title), ("artist", artist), ("album", album), ("language", language), ("genre", genre), ("description", description), ("release_date", release_date), ("external_id", external_id)):
            if key in edited or (provider_match and value and value.strip()):
                changes[key] = value.strip() or None if value else None
        if media_type in {"movie", "show"} and media_kind(Path(safe_name)) == "movie":
            changes["media_type"] = media_type
        changes["metadata_provider"] = metadata_provider.strip() if metadata_provider and metadata_provider.strip() else "manual"
        if provider_match:
            changes["metadata_checked_at"] = datetime.now(timezone.utc).isoformat()
        artwork_bytes = artwork.file.read(15 * 1024 * 1024 + 1) if artwork else b""
        if artwork_bytes:
            if len(artwork_bytes) > 15 * 1024 * 1024:
                raise HTTPException(status_code=413, detail="Artwork upload exceeds 15 MB")
            art_path, dominant_color = persist_artwork_bytes(artwork_bytes, row["checksum"])
            if art_path:
                changes["artwork_path"] = art_path
                changes["dominant_color"] = dominant_color
        elif artwork_url:
            art_path, dominant_color = persist_artwork(artwork_url, row["checksum"])
            if art_path:
                changes["artwork_path"] = art_path
                changes["dominant_color"] = dominant_color
        if changes:
            db.execute(f"UPDATE media SET {', '.join(f'{key} = ?' for key in changes)} WHERE id = ?", (*changes.values(), row["id"]))
            db.commit()


@app.post("/api/upload")
def upload(
    file: UploadFile = File(...),
    artwork: UploadFile | None = File(default=None),
    folder_id: int | None = Query(default=None),
    metadata_confirmed: bool = Form(default=False),
    title: str | None = Form(default=None),
    artist: str | None = Form(default=None),
    album: str | None = Form(default=None),
    language: str | None = Form(default=None),
    genre: str | None = Form(default=None),
    description: str | None = Form(default=None),
    release_date: str | None = Form(default=None),
    media_type: str | None = Form(default=None),
    external_id: str | None = Form(default=None),
    metadata_provider: str | None = Form(default=None),
    edited_fields: str = Form(default="[]"),
    artwork_url: str | None = Form(default=None),
    drive_upload: bool = Form(default=False),
    force: bool = Form(default=False),
    _: None = Depends(require_token),
) -> dict[str, str]:
    safe_name = Path((file.filename or "upload.bin").replace("\\", "/")).name
    if not safe_name or safe_name in {".", ".."}:
        raise HTTPException(status_code=400, detail="File name is required")
    with connection() as db:
        if folder_id is not None and not db.execute("SELECT 1 FROM folders WHERE id = ? AND deleted_at IS NULL", (folder_id,)).fetchone():
            raise HTTPException(status_code=404, detail="Destination folder not found")
        relative_path = folder_path(db, folder_id) / safe_name
        destination = IMPORT_ROOT / relative_path
    indexed_destination = MEDIA_ROOT / relative_path
    if destination.exists() or indexed_destination.exists():
        raise HTTPException(status_code=409, detail="A file with that name already exists in the destination")
    destination.parent.mkdir(parents=True, exist_ok=True)
    with destination.open("wb") as output:
        copied = 0
        while chunk := file.file.read(1024 * 1024):
            copied += len(chunk)
            if copied > MAX_UPLOAD_BYTES:
                destination.unlink(missing_ok=True)
                raise HTTPException(status_code=413, detail="Upload exceeds storage limit")
            output.write(chunk)
    is_drive = drive_upload is True
    allow_duplicate = force is True
    if not is_drive and not allow_duplicate:
        file_checksum = _file_sha256(destination)
        with connection() as db:
            dup = _find_duplicate_media(
                db,
                kind=media_kind(Path(safe_name)),
                filename=safe_name,
                size=destination.stat().st_size,
                checksum=file_checksum,
                title=title if isinstance(title, str) else None,
                artist=artist if isinstance(artist, str) else None,
                album=album if isinstance(album, str) else None,
                external_id=external_id if isinstance(external_id, str) else None,
                release_date=release_date if isinstance(release_date, str) else None,
            )
        if dup:
            destination.unlink(missing_ok=True)
            raise HTTPException(status_code=409, detail=dup["reason"])
    scan_library(enrich_external=not metadata_confirmed and not drive_upload)
    if metadata_confirmed and not drive_upload:
        _apply_confirmed_metadata(
            relative_path,
            safe_name,
            title=title,
            artist=artist,
            album=album,
            language=language,
            genre=genre,
            description=description,
            release_date=release_date,
            media_type=media_type,
            external_id=external_id,
            metadata_provider=metadata_provider,
            edited_fields=edited_fields,
            artwork=artwork,
            artwork_url=artwork_url,
        )
    if drive_upload:
        with connection() as db:
            db.execute("UPDATE media SET kind = 'file', media_type = 'file' WHERE path = ?", (relative_path.as_posix(),))
            db.commit()
    audit("upload.create", safe_name)
    return {"status": "indexed", "name": safe_name}


@app.post("/api/uploads")
def create_upload(
    name: str,
    total: int = Query(..., gt=0),
    folder_id: int | None = Query(default=None),
    drive_upload: bool = Query(default=False),
    _: None = Depends(require_token),
    checksum: str | None = Query(default=None),
    force: bool = Query(default=False),
) -> dict[str, Any]:
    safe_name = Path(name.replace("\\", "/")).name
    if not safe_name or safe_name in {".", ".."}:
        raise HTTPException(status_code=400, detail="File name is required")
    if total > MAX_UPLOAD_BYTES:
        raise HTTPException(status_code=413, detail="Upload exceeds storage limit")
    upload_id = secrets.token_urlsafe(16)
    UPLOAD_SESSION_ROOT.mkdir(parents=True, exist_ok=True)
    path = UPLOAD_SESSION_ROOT / upload_id
    with connection() as db:
        if folder_id is not None and not db.execute("SELECT 1 FROM folders WHERE id = ? AND deleted_at IS NULL", (folder_id,)).fetchone():
            raise HTTPException(status_code=404, detail="Folder not found")
        relative = folder_path(db, folder_id) / safe_name
        if (IMPORT_ROOT / relative).exists() or (MEDIA_ROOT / relative).exists() or db.execute("SELECT 1 FROM media WHERE path = ?", (relative.as_posix(),)).fetchone():
            raise HTTPException(status_code=409, detail="A file with that name already exists in the destination")
        if not (drive_upload is True) and not (force is True):
            dup = _find_duplicate_media(
                db,
                kind=media_kind(Path(safe_name)),
                filename=safe_name,
                size=total,
                checksum=checksum if isinstance(checksum, str) else None,
            )
            if dup:
                raise HTTPException(status_code=409, detail=dup["reason"])
        db.execute("INSERT INTO upload_sessions(id, name, total, path, created_at, folder_id, drive_upload) VALUES(?, ?, ?, ?, ?, ?, ?)", (upload_id, safe_name, total, str(path), datetime.now(timezone.utc).isoformat(), folder_id, int(bool(drive_upload))))
        db.commit()
    path.touch()
    return {"id": upload_id, "received": 0, "total": total}


@app.patch("/api/uploads/{upload_id}")
def append_upload(
    upload_id: str,
    offset: int = Query(..., ge=0),
    chunk: UploadFile = File(...),
    _: None = Depends(require_token),
) -> dict[str, Any]:
    with UPLOAD_SESSION_LOCK:
        with connection() as db:
            session = db.execute("SELECT * FROM upload_sessions WHERE id = ?", (upload_id,)).fetchone()
        if not session:
            raise HTTPException(status_code=404, detail="Upload session not found")
        if offset != session["received"]:
            raise HTTPException(status_code=409, detail=f"Upload offset mismatch; expected {session['received']}")
        path = Path(session["path"])
        actual_size = path.stat().st_size
        if actual_size < session["received"]:
            raise HTTPException(status_code=409, detail="Upload session data is inconsistent")
        if actual_size > session["received"]:
            with path.open("r+b") as output:
                output.truncate(session["received"])
        received = session["received"]
        data = chunk.file.read(min(session["total"] - received + 1, MAX_UPLOAD_CHUNK_BYTES + 1))
        if not data:
            raise HTTPException(status_code=400, detail="Upload chunk is empty")
        if len(data) > MAX_UPLOAD_CHUNK_BYTES:
            raise HTTPException(status_code=413, detail="Upload chunk exceeds the chunk size limit")
        if received + len(data) > session["total"] or received + len(data) > MAX_UPLOAD_BYTES:
            raise HTTPException(status_code=413, detail="Chunk exceeds the declared upload size")
        received += len(data)
        with path.open("ab") as output:
            output.write(data)
        with connection() as db:
            cursor = db.execute("UPDATE upload_sessions SET received = ? WHERE id = ? AND received = ?", (received, upload_id, offset))
            if cursor.rowcount != 1:
                raise HTTPException(status_code=409, detail="Upload session changed while appending the chunk")
            db.commit()
        return {"id": upload_id, "received": received, "total": session["total"], "complete": received >= session["total"]}


@app.get("/api/uploads/{upload_id}")
def upload_status(upload_id: str, _: None = Depends(require_token)) -> dict[str, Any]:
    with connection() as db:
        session = db.execute("SELECT id, name, total, received FROM upload_sessions WHERE id = ?", (upload_id,)).fetchone()
    if not session:
        raise HTTPException(status_code=404, detail="Upload session not found")
    return dict(session)


def _move_upload_file(source: Path, destination: Path) -> None:
    try:
        source.replace(destination)
        return
    except OSError as error:
        if error.errno != errno.EXDEV:
            raise

    descriptor, temporary_name = tempfile.mkstemp(prefix=".upload-", suffix=".tmp", dir=destination.parent)
    temporary_path = Path(temporary_name)
    try:
        with os.fdopen(descriptor, "wb") as output, source.open("rb") as uploaded_file:
            shutil.copyfileobj(uploaded_file, output)
            output.flush()
            os.fsync(output.fileno())
        os.replace(temporary_path, destination)
        source.unlink()
    finally:
        temporary_path.unlink(missing_ok=True)


@app.post("/api/uploads/{upload_id}/complete")
def complete_upload(
    upload_id: str,
    drive_upload: bool = Query(default=False),
    artwork: UploadFile | None = File(default=None),
    metadata_confirmed: bool = Form(default=False),
    title: str | None = Form(default=None),
    artist: str | None = Form(default=None),
    album: str | None = Form(default=None),
    language: str | None = Form(default=None),
    genre: str | None = Form(default=None),
    description: str | None = Form(default=None),
    release_date: str | None = Form(default=None),
    media_type: str | None = Form(default=None),
    external_id: str | None = Form(default=None),
    metadata_provider: str | None = Form(default=None),
    edited_fields: str = Form(default="[]"),
    artwork_url: str | None = Form(default=None),
    force: bool = Form(default=False),
    _: None = Depends(require_token),
) -> dict[str, str]:
    with UPLOAD_SESSION_LOCK:
        with connection() as db:
            session = db.execute("SELECT * FROM upload_sessions WHERE id = ?", (upload_id,)).fetchone()
            if not session:
                raise HTTPException(status_code=404, detail="Upload session not found")
            source = Path(session["path"])
            if session["received"] != session["total"] or not source.is_file() or source.stat().st_size != session["total"]:
                raise HTTPException(status_code=409, detail="Upload is incomplete")
            name = Path(session["name"].replace("\\", "/")).name
            if not name or name in {".", ".."}:
                raise HTTPException(status_code=400, detail="File name is required")
            if session["folder_id"] is not None and not db.execute("SELECT 1 FROM folders WHERE id = ? AND deleted_at IS NULL", (session["folder_id"],)).fetchone():
                raise HTTPException(status_code=404, detail="Destination folder not found")
            relative = folder_path(db, session["folder_id"]) / name
            destination = IMPORT_ROOT / relative
            indexed_destination = MEDIA_ROOT / relative
            if destination.exists() or indexed_destination.exists() or db.execute("SELECT 1 FROM media WHERE path = ?", (relative.as_posix(),)).fetchone():
                raise HTTPException(status_code=409, detail="A file with that name already exists in the destination")
            is_drive = bool(session["drive_upload"] or (drive_upload is True))
            allow_duplicate = force is True
            if not is_drive and not allow_duplicate:
                file_checksum = _file_sha256(source)
                dup = _find_duplicate_media(
                    db,
                    kind=media_kind(Path(name)),
                    filename=name,
                    size=source.stat().st_size,
                    checksum=file_checksum,
                    title=title if isinstance(title, str) else None,
                    artist=artist if isinstance(artist, str) else None,
                    album=album if isinstance(album, str) else None,
                    external_id=external_id if isinstance(external_id, str) else None,
                    release_date=release_date if isinstance(release_date, str) else None,
                )
                if dup:
                    source.unlink(missing_ok=True)
                    db.execute("DELETE FROM upload_sessions WHERE id = ?", (upload_id,))
                    db.commit()
                    raise HTTPException(status_code=409, detail=dup["reason"])
            destination.parent.mkdir(parents=True, exist_ok=True)
            _move_upload_file(source, destination)
            db.execute("DELETE FROM upload_sessions WHERE id = ?", (upload_id,))
            db.commit()
    confirmed = metadata_confirmed is True
    scan_library(enrich_external=not is_drive and not confirmed)
    if confirmed and not is_drive:
        _apply_confirmed_metadata(
            relative,
            name,
            title=title if isinstance(title, str) else None,
            artist=artist if isinstance(artist, str) else None,
            album=album if isinstance(album, str) else None,
            language=language if isinstance(language, str) else None,
            genre=genre if isinstance(genre, str) else None,
            description=description if isinstance(description, str) else None,
            release_date=release_date if isinstance(release_date, str) else None,
            media_type=media_type if isinstance(media_type, str) else None,
            external_id=external_id if isinstance(external_id, str) else None,
            metadata_provider=metadata_provider if isinstance(metadata_provider, str) else None,
            edited_fields=edited_fields if isinstance(edited_fields, str) else "[]",
            artwork=artwork if hasattr(artwork, "file") else None,
            artwork_url=artwork_url if isinstance(artwork_url, str) else None,
        )
    if is_drive:
        with connection() as db:
            db.execute("UPDATE media SET kind = 'file', media_type = 'file' WHERE path = ?", (relative.as_posix(),))
            db.commit()
    audit("upload.create", name)
    return {"status": "indexed", "name": name}


@app.delete("/api/uploads/{upload_id}")
def cancel_upload(upload_id: str, _: None = Depends(require_token)) -> dict[str, str]:
    with UPLOAD_SESSION_LOCK:
        with connection() as db:
            session = db.execute("SELECT path FROM upload_sessions WHERE id = ?", (upload_id,)).fetchone()
            if not session:
                return {"status": "cancelled"}
            path = Path(session["path"]).resolve()
            upload_root = UPLOAD_SESSION_ROOT.resolve()
            if upload_root in path.parents and path.is_file():
                path.unlink()
            db.execute("DELETE FROM upload_sessions WHERE id = ?", (upload_id,))
            db.commit()
    return {"status": "cancelled"}


@app.get("/api/media/{media_id}")
def stream(media_id: int, _: None = Depends(require_token)) -> FileResponse:
    with connection() as db:
        row = db.execute("SELECT * FROM media WHERE id = ? AND deleted_at IS NULL", (media_id,)).fetchone()
    if not row:
        raise HTTPException(status_code=404, detail="Media not found")
    path = (MEDIA_ROOT / row["path"]).resolve()
    if MEDIA_ROOT.resolve() not in path.parents or not path.is_file():
        raise HTTPException(status_code=404, detail="Media file not found")
    return FileResponse(path, media_type=row["mime"] or "application/octet-stream")


@app.patch("/api/media/{media_id}")
def update_media(media_id: int, update: MediaUpdate, _: None = Depends(require_token)) -> dict[str, Any]:
    changes = update.model_dump(exclude_unset=True)
    if not changes:
        raise HTTPException(status_code=400, detail="No changes supplied")
    with connection() as db:
        row = db.execute("SELECT * FROM media WHERE id = ? AND deleted_at IS NULL", (media_id,)).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Media not found")
        if "media_type" in changes and (row["kind"] != "movie" or changes["media_type"] not in {"movie", "show"}):
            raise HTTPException(status_code=400, detail="Media type must be movie or show for video files")
        if "name" in changes or "folder_id" in changes:
            safe_name = Path(str(changes.get("name", row["name"])).replace("\\", "/")).name.strip()
            if not safe_name or safe_name in {".", ".."}:
                raise HTTPException(status_code=400, detail="File name is required")
            folder_id = changes.get("folder_id", row["folder_id"])
            if folder_id is not None and not db.execute("SELECT 1 FROM folders WHERE id = ? AND deleted_at IS NULL", (folder_id,)).fetchone():
                raise HTTPException(status_code=404, detail="Destination folder not found")
            relative_folder = folder_path(db, folder_id) if folder_id is not None else Path()
            source = (MEDIA_ROOT / row["path"]).resolve()
            target_directory = (MEDIA_ROOT / relative_folder).resolve()
            root = MEDIA_ROOT.resolve()
            if target_directory != root and root not in target_directory.parents:
                raise HTTPException(status_code=400, detail="Invalid destination folder")
            target = target_directory / safe_name
            if root not in target.resolve().parents:
                raise HTTPException(status_code=400, detail="Invalid filename")
            if target.exists() and target.resolve() != source:
                raise HTTPException(status_code=409, detail="A file with that name already exists in the destination")
            target.parent.mkdir(parents=True, exist_ok=True)
            if source != target.resolve():
                source.rename(target)
            changes["name"] = safe_name
            changes["path"] = str(target.resolve().relative_to(root))
            changes["folder_id"] = folder_id
        assignments = ", ".join(f"{key} = ?" for key in changes)
        db.execute(f"UPDATE media SET {assignments} WHERE id = ?", (*changes.values(), media_id))
        db.commit()
        result = db.execute("SELECT * FROM media WHERE id = ?", (media_id,)).fetchone()
    audit("media.update", result["name"])
    return dict(result)


@app.delete("/api/media/{media_id}")
def delete_media(media_id: int, _: None = Depends(require_token)) -> dict[str, int]:
    with connection() as db:
        row = db.execute("SELECT name FROM media WHERE id = ? AND deleted_at IS NULL", (media_id,)).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Media not found")
        db.execute("UPDATE media SET deleted_at = ? WHERE id = ?", (datetime.now(timezone.utc).isoformat(), media_id))
        db.commit()
    audit("media.trash", row["name"])
    return {"deleted": media_id}


@app.get("/api/progress/{media_id}")
def get_progress(media_id: int, _: None = Depends(require_token)) -> dict[str, float]:
    with connection() as db:
        row = db.execute("SELECT position FROM progress WHERE media_id = ?", (media_id,)).fetchone()
    return {"position": row["position"] if row else 0}


@app.get("/api/progress")
def get_all_progress(_: None = Depends(require_token)) -> list[dict[str, int | float]]:
    with connection() as db:
        rows = db.execute("SELECT media_id, position FROM progress ORDER BY media_id").fetchall()
    return [dict(row) for row in rows]


@app.put("/api/progress/{media_id}")
def save_progress(media_id: int, progress: ProgressUpdate, _: None = Depends(require_token)) -> dict[str, float]:
    with connection() as db:
        db.execute("INSERT INTO progress(media_id, position, updated_at) VALUES(?, ?, ?) ON CONFLICT(media_id) DO UPDATE SET position = excluded.position, updated_at = excluded.updated_at", (media_id, max(0, progress.position), datetime.now(timezone.utc).isoformat()))
        db.commit()
    return {"position": max(0, progress.position)}


@app.get("/api/stats")
def stats(_: None = Depends(require_token)) -> dict[str, int]:
    with connection() as db:
        row = db.execute("SELECT COUNT(*) AS items, COALESCE(SUM(size), 0) AS bytes FROM media WHERE deleted_at IS NULL").fetchone()
    usage = shutil.disk_usage(MEDIA_ROOT)
    return {"items": row["items"], "bytes": row["bytes"], "free_bytes": usage.free, "total_bytes": usage.total}


@app.get("/api/system/metrics")
def system_metrics_snapshot(
    range_hours: int = Query(default=6, ge=1, le=24),
    _: None = Depends(require_token),
) -> dict[str, Any]:
    """Return read-only host performance metrics and bounded in-memory history."""
    return system_metrics.snapshot(range_hours=range_hours)


@app.get("/api/audit")
def audit_events(limit: int = Query(default=20, ge=1, le=100), _: None = Depends(require_token)) -> list[dict[str, Any]]:
    with connection() as db:
        rows = db.execute("SELECT id, action, subject, created_at FROM audit_events ORDER BY id DESC LIMIT ?", (limit,)).fetchall()
    return [dict(row) for row in rows]


@app.post("/api/backup")
def backup(_: None = Depends(require_token)) -> dict[str, str]:
    backup_root = MEDIA_ROOT.parent / "backups"
    backup_root.mkdir(parents=True, exist_ok=True)
    destination = backup_root / f"nas-{datetime.now(timezone.utc).strftime('%Y%m%d-%H%M%S')}.db"
    with connection() as source, sqlite3.connect(destination) as target:
        source.backup(target)
    audit("database.backup", destination.name)
    return {"path": str(destination.relative_to(MEDIA_ROOT.parent))}

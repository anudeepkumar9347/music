import asyncio
import errno
import io
import os
import shutil
import sys
import tempfile
import time
import unittest
import zipfile
from pathlib import Path
from unittest import mock

from fastapi import HTTPException, Request, UploadFile

TEST_ROOT = tempfile.TemporaryDirectory(prefix="orbit-drive-tests-")
os.environ["DATA_ROOT"] = TEST_ROOT.name
os.environ.pop("MEDIA_ROOT", None)
os.environ.pop("DB_PATH", None)
os.environ["API_TOKEN"] = "test-token"
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app import main


class DriveFeatureTests(unittest.TestCase):
    def setUp(self):
        for path in (
            main.MEDIA_ROOT,
            main.IMPORT_ROOT,
            main.UPLOAD_SESSION_ROOT,
            main.ARTWORK_ROOT,
            main.DATA_ROOT / "download-cache",
        ):
            if path.exists():
                shutil.rmtree(path)
            path.mkdir(parents=True, exist_ok=True)
        if main.DB_PATH.exists():
            main.DB_PATH.unlink()
        main.REQUESTS.clear()
        main.initialise()

    @staticmethod
    def request(path: str, method: str = "POST") -> Request:
        return Request(
            {
                "type": "http",
                "http_version": "1.1",
                "method": method,
                "scheme": "http",
                "path": path,
                "raw_path": path.encode(),
                "query_string": b"",
                "headers": [],
                "server": ("test", 80),
                "client": ("test", 1),
            }
        )

    def add_media(self, name: str, folder_id: int | None = None) -> int:
        with main.connection() as db:
            relative = main.folder_path(db, folder_id) / name
        path = main.MEDIA_ROOT / relative
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(b"drive test content")
        with main.connection() as db:
            cursor = db.execute(
                "INSERT INTO media(name, path, kind, size, mime, created_at, folder_id) VALUES(?, ?, 'file', ?, 'text/plain', ?, ?)",
                (name, relative.as_posix(), path.stat().st_size, "2026-01-01T00:00:00+00:00", folder_id),
            )
            db.commit()
        return int(cursor.lastrowid)

    def test_upload_endpoints_are_exempt_from_request_rate_limit(self):
        main.REQUESTS["test-token"] = [time.time()] * main.RATE_LIMIT

        main.require_token(self.request("/api/upload"), authorization="Bearer test-token")
        main.require_token(self.request("/api/uploads"), authorization="Bearer test-token")
        main.require_token(self.request("/api/uploads/session/chunk", "PATCH"), authorization="Bearer test-token")
        main.require_token(self.request("/api/uploads/session/complete"), authorization="Bearer test-token")
        main.require_token(self.request("/api/folders"), authorization="Bearer test-token")
        self.assertEqual(len(main.REQUESTS["test-token"]), main.RATE_LIMIT)

        with self.assertRaises(HTTPException) as limited:
            main.require_token(self.request("/api/stats"), authorization="Bearer test-token")
        self.assertEqual(limited.exception.status_code, 429)
        with self.assertRaises(HTTPException) as folders_limited:
            main.require_token(self.request("/api/folders", "GET"), authorization="Bearer test-token")
        self.assertEqual(folders_limited.exception.status_code, 429)

        with self.assertRaises(HTTPException) as unauthenticated:
            main.require_token(self.request("/api/upload"), authorization=None, token=None)
        self.assertEqual(unauthenticated.exception.status_code, 401)

    def test_file_can_be_trashed_and_restored_without_losing_contents(self):
        media_id = self.add_media("notes.txt")

        main.delete_media(media_id, None)

        self.assertEqual(main.library(kind="file", _=None), [])
        self.assertEqual(main.list_trash(_=None)[0]["type"], "file")
        self.assertEqual(main.stats(_=None)["items"], 0)

        main.restore_trash(main.TrashItems(items=[main.DriveItemRef(type="file", id=media_id)]), None)

        self.assertEqual(len(main.library(kind="file", _=None)), 1)
        self.assertEqual((main.MEDIA_ROOT / "notes.txt").read_bytes(), b"drive test content")

    def test_folder_trash_restores_its_nested_folders_and_files(self):
        folder = main.create_folder(main.FolderInput(name="Projects"), None)
        nested = main.create_folder(main.FolderInput(name="Drafts", parent_id=folder["id"]), None)
        media_id = self.add_media("plan.txt", nested["id"])

        main.delete_folder(folder["id"], None)

        self.assertEqual([item["name"] for item in main.list_trash(_=None)], ["Projects"])
        main.restore_trash(main.TrashItems(items=[main.DriveItemRef(type="folder", id=folder["id"])]), None)
        self.assertEqual({item["id"] for item in main.folders(_=None)}, {folder["id"], nested["id"]})
        self.assertEqual(main.library(kind="file", _=None)[0]["id"], media_id)

    def test_resumable_upload_checks_offsets_and_finalizes(self):
        session = main.create_upload("draft.txt", 5, None, None)
        result = main.append_upload(
            session["id"],
            offset=0,
            chunk=UploadFile(filename="chunk.bin", file=io.BytesIO(b"he")),
            _=None,
        )
        self.assertEqual(result["received"], 2)
        self.assertEqual(main.upload_status(session["id"], None)["received"], 2)
        with self.assertRaises(HTTPException) as mismatch:
            main.append_upload(
                session["id"],
                offset=0,
                chunk=UploadFile(filename="chunk.bin", file=io.BytesIO(b"llo")),
                _=None,
            )
        self.assertEqual(mismatch.exception.status_code, 409)
        result = main.append_upload(
            session["id"],
            offset=2,
            chunk=UploadFile(filename="chunk.bin", file=io.BytesIO(b"llo")),
            _=None,
        )
        self.assertTrue(result["complete"])

        self.assertEqual(main.complete_upload(session["id"], None)["status"], "indexed")
        self.assertEqual(main.library(kind="file", _=None)[0]["name"], "draft.txt")

    def test_resumable_upload_finalizes_across_filesystems(self):
        folder = main.create_folder(main.FolderInput(name="Documents"), None)
        payload = b"%PDF-1.7 arbitrary content"
        session = main.create_upload("report.pdf", len(payload), folder["id"], None)
        main.append_upload(
            session["id"],
            offset=0,
            chunk=UploadFile(filename="chunk.bin", file=io.BytesIO(payload)),
            _=None,
        )
        source = main.UPLOAD_SESSION_ROOT / session["id"]
        original_replace = Path.replace

        def raise_cross_device_error(path: Path, target: Path) -> Path:
            if path == source:
                raise OSError(errno.EXDEV, "Invalid cross-device link")
            return original_replace(path, target)

        with mock.patch.object(Path, "replace", new=raise_cross_device_error):
            result = main.complete_upload(session["id"], None)

        stored = main.MEDIA_ROOT / "Documents" / "report.pdf"
        self.assertEqual(result["status"], "indexed")
        self.assertEqual(stored.read_bytes(), payload)
        self.assertFalse(source.exists())

    def test_drive_video_upload_stays_out_of_movies_library(self):
        payload = b"drive video"
        session = main.create_upload("clip.mp4", len(payload), None, True, None)
        main.append_upload(
            session["id"],
            offset=0,
            chunk=UploadFile(filename="chunk.bin", file=io.BytesIO(payload)),
            _=None,
        )

        main.complete_upload(session["id"], None)

        self.assertEqual([item["name"] for item in main.library(kind="file", _=None)], ["clip.mp4"])
        self.assertEqual(main.library(kind="movie", _=None), [])

    def test_non_drive_video_upload_remains_in_movies_library(self):
        payload = b"movie video"
        session = main.create_upload("film.mp4", len(payload), None, False, None)
        main.append_upload(
            session["id"],
            offset=0,
            chunk=UploadFile(filename="chunk.bin", file=io.BytesIO(payload)),
            _=None,
        )

        main.complete_upload(session["id"], None)

        self.assertEqual(main.library(kind="file", _=None), [])
        self.assertEqual([item["name"] for item in main.library(kind="movie", _=None)], ["film.mp4"])

    def test_resumable_movie_upload_persists_confirmed_metadata(self):
        payload = b"movie bytes"
        session = main.create_upload("A Silent Voice (2016).mkv", len(payload), None, False, None)
        main.append_upload(
            session["id"],
            offset=0,
            chunk=UploadFile(filename="chunk.bin", file=io.BytesIO(payload)),
            _=None,
        )

        result = main.complete_upload(
            session["id"],
            drive_upload=False,
            metadata_confirmed=True,
            title="A Silent Voice: The Movie",
            language="Japanese",
            genre="Animation, Drama",
            description="A redemption story.",
            release_date="2016-09-17",
            media_type="movie",
            external_id="omdb:tt5323662",
            metadata_provider="omdb",
            edited_fields='["title","language","genre"]',
            _=None,
        )

        self.assertEqual(result["status"], "indexed")
        movies = main.library(kind="movie", _=None)
        self.assertEqual(len(movies), 1)
        self.assertEqual(movies[0]["title"], "A Silent Voice: The Movie")
        self.assertEqual(movies[0]["language"], "Japanese")
        self.assertEqual(movies[0]["genre"], "Animation, Drama")
        self.assertEqual(movies[0]["release_date"], "2016-09-17")
        self.assertEqual(movies[0]["external_id"], "omdb:tt5323662")
        self.assertEqual(movies[0]["metadata_provider"], "omdb")

    def test_duplicate_detection_checks_checksum_file_and_metadata(self):
        payload = b"identical-song-audio-bytes"
        session = main.create_upload("track-one.mp3", len(payload), None, False, None)
        main.append_upload(
            session["id"],
            offset=0,
            chunk=UploadFile(filename="chunk.bin", file=io.BytesIO(payload)),
            _=None,
        )
        main.complete_upload(
            session["id"],
            drive_upload=False,
            metadata_confirmed=True,
            title="Keshava Madhava",
            artist="Sid Sriram",
            album="Singles",
            external_id="musicbrainz:abc-123",
            metadata_provider="musicbrainz",
            edited_fields='["title","artist","album"]',
            _=None,
        )

        # 1. Renamed file with identical SHA-256 checksum is detected
        checksum = main._file_sha256(main.MEDIA_ROOT / "track-one.mp3")
        by_checksum = main.check_upload_duplicate(
            main.DuplicateCheckInput(kind="music", filename="renamed.mp3", size=999, checksum=checksum),
            _=None,
        )
        self.assertTrue(by_checksum["duplicate"])
        self.assertEqual(by_checksum["match_type"], "checksum")

        # 2. Different file bytes but matching metadata (title + artist) is detected
        by_meta = main.check_upload_duplicate(
            main.DuplicateCheckInput(
                kind="music",
                filename="different-rip.flac",
                size=12345,
                title="keshava madhava",
                artist="Sid Sriram",
            ),
            _=None,
        )
        self.assertTrue(by_meta["duplicate"])
        self.assertEqual(by_meta["match_type"], "metadata")

        # 3. Server rejects duplicate resumable completion unless force=True
        dup_session = main.create_upload("different-rip.mp3", len(payload), None, False, None)
        main.append_upload(
            dup_session["id"],
            offset=0,
            chunk=UploadFile(filename="chunk.bin", file=io.BytesIO(payload)),
            _=None,
        )
        with self.assertRaises(HTTPException) as conflict:
            main.complete_upload(
                dup_session["id"],
                drive_upload=False,
                metadata_confirmed=True,
                title="Keshava Madhava",
                artist="Sid Sriram",
                _=None,
            )
        self.assertEqual(conflict.exception.status_code, 409)

    def test_image_thumbnail_is_resized_and_cached(self):
        if main.Image is None:
            self.skipTest("Pillow is not installed")
        image_path = main.MEDIA_ROOT / "photo.png"
        main.Image.new("RGB", (800, 600), color="blue").save(image_path)
        with main.connection() as db:
            cursor = db.execute(
                "INSERT INTO media(name, path, kind, size, mime, checksum, created_at) VALUES(?, ?, 'file', ?, 'image/png', 'image-checksum', ?)",
                ("photo.png", "photo.png", image_path.stat().st_size, "2026-01-01T00:00:00+00:00"),
            )
            db.commit()
        media_id = int(cursor.lastrowid)

        response = main.media_thumbnail(media_id, None)

        with main.Image.open(response.path) as thumbnail:
            self.assertLessEqual(max(thumbnail.size), 384)
        self.assertEqual(main.media_thumbnail(media_id, None).path, response.path)

    def test_bulk_progress_returns_saved_positions(self):
        first_id = self.add_media("first.mp4")
        second_id = self.add_media("second.mp4")
        main.save_progress(first_id, main.ProgressUpdate(position=42.5), None)

        self.assertEqual(
            main.get_all_progress(None),
            [{"media_id": first_id, "position": 42.5}],
        )
        self.assertEqual(main.get_progress(second_id, None)["position"], 0)

    def test_permanent_delete_removes_trashed_file_data(self):
        media_id = self.add_media("remove.txt")
        main.delete_media(media_id, None)

        result = main.permanently_delete_trash(
            main.TrashItems(items=[main.DriveItemRef(type="file", id=media_id)]),
            None,
        )

        self.assertEqual(result["files"], 1)
        self.assertFalse((main.MEDIA_ROOT / "remove.txt").exists())
        self.assertEqual(main.list_trash(_=None), [])

    def test_folder_download_is_a_zip_with_nested_files(self):
        folder = main.create_folder(main.FolderInput(name="Archive"), None)
        nested = main.create_folder(main.FolderInput(name="Inside", parent_id=folder["id"]), None)
        self.add_media("report.txt", nested["id"])

        response = main.download_folder(folder["id"], None)
        with zipfile.ZipFile(response.path) as archive:
            self.assertIn("Archive/Inside/report.txt", archive.namelist())
            self.assertEqual(archive.read("Archive/Inside/report.txt"), b"drive test content")
        asyncio.run(response.background())

    def test_music_search_combinations_and_provider_cascade(self):
        pairs, primary_title, _ = main.music_query_combinations(
            Path("01 - Ala Vaikunthapurramuloo - Butta Bomma (320 kbps) [iSongs.info].mp3"),
            {"title": None, "artist": None},
        )
        self.assertEqual(primary_title, "Butta Bomma")
        self.assertIn(("Butta Bomma", "Ala Vaikunthapurramuloo"), pairs)
        self.assertIn(("Butta Bomma", None), pairs)

        song_only_pairs, song_title, song_artist = main.music_query_combinations(
            Path("Samajavaragamana (320 kbps).mp3"),
            {"title": None, "artist": None},
        )
        self.assertEqual(song_title, "Samajavaragamana")
        self.assertIsNone(song_artist)
        self.assertIn(("Samajavaragamana", None), song_only_pairs)

        # Cascade automatically falls through iTunes -> Deezer when iTunes misses
        with (
            mock.patch.object(main, "acoustid_recording_id", return_value=None),
            mock.patch.object(main, "itunes_music_metadata_lookup", return_value={}),
            mock.patch.object(
                main,
                "deezer_music_metadata_lookup",
                return_value={
                    "title": "Butta Bomma",
                    "artist": "Armaan Malik",
                    "album": "Ala Vaikunthapurramuloo",
                    "genre": "Soundtrack",
                    "external_id": "deezer:track:999",
                    "metadata_provider": "deezer",
                    "_artwork_url": "https://e-cdns-images.dzcdn.net/images/cover/abc/500x500.jpg",
                },
            ),
            mock.patch.object(main, "musicbrainz_json", return_value=None),
            mock.patch.object(main, "lrclib_lyrics_lookup", return_value="[00:10.00]Butta Bomma"),
        ):
            result = main.music_metadata_lookup(
                Path("Butta Bomma.mp3"),
                {"title": "Butta Bomma", "artist": None},
                force_match=True,
            )
        self.assertEqual(result["metadata_provider"], "deezer")
        self.assertEqual(result["artist"], "Armaan Malik")
        self.assertEqual(result["lyrics"], "[00:10.00]Butta Bomma")


if __name__ == "__main__":
    unittest.main()

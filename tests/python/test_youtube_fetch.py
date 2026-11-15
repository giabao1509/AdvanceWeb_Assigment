"""Offline extractor contract tests. No YouTube, LLM or network access."""
import importlib.util
import io
import json
import os
import sys
import tempfile
import types
import unittest
from contextlib import redirect_stdout, redirect_stderr
from pathlib import Path
from unittest.mock import patch

spec = importlib.util.spec_from_file_location("youtube_fetch", Path(__file__).parents[2] / "apps/worker/src/transcripts/youtube_fetch.py")
fetch = importlib.util.module_from_spec(spec)
spec.loader.exec_module(fetch)


class ExtractorTests(unittest.TestCase):
    def test_large_metadata_emits_only_public_fields(self):
        info = {"title": "Title", "channel": "Channel", "duration": 615,
                "formats": [{"url": "x" * 1_000_000}],
                "automatic_captions": {"en-orig": [{"ext": "vtt", "url": "https://example.invalid/caption?secret=signed"}]},
                "unused": "x" * 11_000_000}
        compact = fetch.compact_metadata(info, fetch.select_caption(info, "vi"))
        self.assertLess(len(json.dumps(compact)), 300)
        self.assertNotIn("signed", json.dumps(compact))
        self.assertEqual(compact["source"], "youtube_auto")

    def test_manual_first_and_live_chat_is_not_a_transcript(self):
        vtt = [{"ext": "vtt", "url": "https://example.invalid/caption"}]
        info = {"subtitles": {"live_chat": vtt, "en": vtt}, "automatic_captions": {"vi": vtt}}
        selected = fetch.select_caption(info, "vi")
        self.assertEqual(selected[:2], ("en", False))
        self.assertIsNone(fetch.select_caption({"subtitles": {"live_chat": vtt}}, "vi"))

    def test_original_auto_before_translation_fallback(self):
        vtt = [{"ext": "vtt", "url": "https://example.invalid/caption"}]
        self.assertEqual(fetch.select_caption({"automatic_captions": {"en-orig": vtt, "en": vtt}}, "fr")[0], "en-orig")

    def invoke(self, info, metadata_only=False, request_error=None):
        requests = []
        class FakeYDL:
            def __init__(self, options):
                self.options = options
            def __enter__(self):
                return self
            def __exit__(self, *args):
                pass
            def extract_info(self, url, download):
                self_test.assertFalse(download)
                requests.append("metadata")
                return info
            def urlopen(self, request):
                requests.append("caption")
                if request_error:
                    raise request_error
                return io.BytesIO(b"WEBVTT\n\n00:00:01.000 --> 00:00:02.000\nCaption")
        self_test = self
        modules = {"yt_dlp": types.SimpleNamespace(YoutubeDL=FakeYDL),
                   "yt_dlp.networking": types.SimpleNamespace(Request=lambda *args, **kwargs: None)}
        stdout, stderr = io.StringIO(), io.StringIO()
        with tempfile.TemporaryDirectory() as temp:
            previous = os.getcwd()
            try:
                os.chdir(temp)
                args = ["youtube_fetch.py", "https://www.youtube.com/watch?v=00000000000", "vi", "7200"]
                if metadata_only:
                    args.append("--metadata-only")
                with patch.dict(sys.modules, modules), patch.object(sys, "argv", args), redirect_stdout(stdout), redirect_stderr(stderr):
                    code = fetch.main()
                exists = Path("caption.vtt").exists()
            finally:
                os.chdir(previous)
        return code, stdout.getvalue(), stderr.getvalue(), requests, exists

    def test_downloads_one_caption_without_second_extraction(self):
        info = {"duration": 100, "subtitles": {"vi": [{"ext": "vtt", "url": "https://example.invalid/caption"}]}}
        code, stdout, _, requests, exists = self.invoke(info)
        self.assertEqual(code, 0)
        self.assertEqual(requests, ["metadata", "caption"])
        self.assertTrue(exists)
        self.assertEqual(json.loads(stdout)["language"], "vi")

    def test_no_captions_and_unsupported_duration_never_download(self):
        for info in ({"duration": 100}, {"duration": 9000}, {"is_live": True}, {"duration": None}):
            if info.get("duration") != 100:
                info["subtitles"] = {"en": [{"ext": "vtt", "url": "https://example.invalid/caption"}]}
            code, _, _, requests, exists = self.invoke(info)
            self.assertEqual(code, 0)
            self.assertEqual(requests, ["metadata"])
            self.assertFalse(exists)

    def test_metadata_only_never_downloads_captions(self):
        info = {"duration": 100, "subtitles": {"en": [{"ext": "vtt", "url": "https://example.invalid/caption"}]}}
        self.assertEqual(self.invoke(info, metadata_only=True)[3], ["metadata"])

    def test_429_retains_retry_after_and_does_not_leak_signed_urls(self):
        error = Exception("HTTP Error 429 at https://example.invalid?secret=signed")
        error.headers = {"Retry-After": "180"}
        info = {"duration": 100, "subtitles": {"en": [{"ext": "vtt", "url": "https://example.invalid/caption"}]}}
        code, stdout, stderr, _, exists = self.invoke(info, request_error=error)
        self.assertEqual(code, 1)
        self.assertFalse(exists)
        self.assertEqual(stdout, "")
        self.assertIn("HTTP Error 429", stderr)
        self.assertIn("RETRY_AFTER_SECONDS=180", stderr)
        self.assertNotIn("signed", stderr)


if __name__ == "__main__":
    unittest.main()

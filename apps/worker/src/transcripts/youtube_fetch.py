"""Extract once, download one caption, emit only bounded public metadata."""
import argparse
import json
import math
import re
import sys
from datetime import datetime, timezone
from email.utils import parsedate_to_datetime
from pathlib import Path


def select_caption(info, requested):
    for auto, collection in ((False, info.get("subtitles")), (True, info.get("automatic_captions"))):
        available = {
            lang: next((f for f in formats if f.get("ext") == "vtt" and f.get("url")), None)
            for lang, formats in (collection or {}).items()
            if lang != "live_chat" and re.fullmatch(r"[\w.-]{1,32}", lang)
        }
        # Prefer original captions to an automatically translated track.
        preferred = [requested, requested + "-orig", "vi-orig", "en-orig", "vi", "en", *available]
        for lang in preferred:
            if available.get(lang):
                return lang, auto, available[lang]
    return None


def compact_metadata(info, selected):
    return {
        "title": str(info.get("title") or "")[:1000],
        "channel": str(info.get("channel") or "")[:500],
        "duration": info.get("duration") if isinstance(info.get("duration"), (int, float)) and math.isfinite(info["duration"]) else None,
        "is_live": bool(info.get("is_live")),
        "language": selected[0] if selected else None,
        "source": ("youtube_auto" if selected[1] else "youtube_manual") if selected else None,
    }


def retry_after_seconds(error):
    seen = set()
    while error and id(error) not in seen:
        seen.add(id(error))
        headers = getattr(error, "headers", None) or getattr(getattr(error, "response", None), "headers", None)
        value = headers.get("Retry-After") if headers else None
        if value:
            try:
                return max(0, math.ceil(float(value)))
            except ValueError:
                try:
                    return max(0, math.ceil((parsedate_to_datetime(value) - datetime.now(timezone.utc)).total_seconds()))
                except (TypeError, ValueError, OverflowError):
                    pass
        error = getattr(error, "cause", None) or getattr(error, "__cause__", None) or getattr(error, "__context__", None)
    return None


def main():
    from yt_dlp import YoutubeDL
    from yt_dlp.networking import Request

    parser = argparse.ArgumentParser()
    parser.add_argument("url")
    parser.add_argument("language")
    parser.add_argument("max_duration", type=int)
    parser.add_argument("--metadata-only", action="store_true")
    args = parser.parse_args()

    class QuietLogger:
        def debug(self, message):
            pass

        def warning(self, message):
            pass

        def error(self, message):
            # Do not output signed URLs, cookies, or huge extractor diagnostics.
            pass

    try:
        with YoutubeDL({"quiet": True, "no_warnings": True, "logger": QuietLogger(),
                        "noplaylist": True, "skip_download": True, "retries": 0,
                        "extractor_retries": 0, "socket_timeout": 20}) as ydl:
            info = ydl.extract_info(args.url, download=False)
            selected = select_caption(info, args.language)
            meta = compact_metadata(info, selected)
            duration = meta["duration"]
            valid = isinstance(duration, (int, float)) and math.isfinite(duration) and 0 < duration <= args.max_duration and not meta["is_live"]
            if selected and valid and not args.metadata_only:
                headers = dict(info.get("http_headers") or {})
                headers.update(selected[2].get("http_headers") or {})
                with ydl.urlopen(Request(selected[2]["url"], headers=headers)) as response:
                    body = response.read(8_000_001)
                if len(body) > 8_000_000:
                    print("CAPTION_SIZE_LIMIT", file=sys.stderr)
                    return 1
                Path("caption.vtt").write_bytes(body)
            print(json.dumps(meta, ensure_ascii=True, allow_nan=False))
        return 0
    except Exception as error:
        # Classify locally without leaking the exception's signed caption URL.
        diagnostic = str(error)
        labels = [(r"HTTP(?: Error)? 429|Too Many Requests", "HTTP Error 429"),
                  (r"Private video|This video is private", "Private video"),
                  (r"not available in your country|geo.restricted", "geo.restricted"),
                  (r"age.restricted|confirm your age", "age.restricted"),
                  (r"not a bot|confirm you.re not|sign in to confirm", "not a bot"),
                  (r"Video unavailable|has been removed|video is not available", "Video unavailable"),
                  (r"HTTP(?: Error)? 403|Forbidden", "HTTP Error 403"),
                  (r"timed out|timeout|Temporary failure|Connection reset|Network is unreachable", "YOUTUBE_NETWORK_TEMPORARY")]
        label = next((value for pattern, value in labels if re.search(pattern, diagnostic, re.I)), "YOUTUBE_EXTRACTION_FAILED")
        print(label, file=sys.stderr)
        retry_after = retry_after_seconds(error)
        if retry_after is not None:
            print("RETRY_AFTER_SECONDS=" + str(min(retry_after, 604800)), file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main())

"""Isitilgan yt-dlp: og'ir modullar oldindan yuklangan holda buyruqni kutadi (stdin'dan bitta JSON qator — argumentlar).
Har jarayon bitta yuklashga ishlaydi va tugaydi, shuning uchun /stop uni darhol o'chira oladi."""
import json, sys
import yt_dlp
from yt_dlp.extractor import instagram, soundcloud, tiktok, youtube  # noqa: F401

try:
    import curl_cffi  # noqa: F401
except ImportError:
    pass
line = sys.stdin.readline()
if line.strip():
    yt_dlp.main(json.loads(line))

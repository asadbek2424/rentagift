"""Videodagi qo'shiqni tanish. Tashqariga ovozning o'zi emas, faqat uning "barmoq izi" boradi.
Kirish: 12 soniyalik bo'laklar (wav). Chiqish: {"title","artist"} yoki {}."""
import asyncio, json, sys
from shazamio import Shazam


async def main():
    seen, failed = {}, 0
    async with Shazam() as s:
        for f in sys.argv[1:]:
            try:
                a = await asyncio.wait_for(s.recognize(f), 9)
            except Exception as e:
                failed += 1
                print(type(e).__name__, str(e)[:200], file=sys.stderr)
                continue
            t, m = a.get("track") or {}, a.get("matches") or []
            if not t.get("title") or not m:
                continue
            r = {"title": t["title"], "artist": t.get("subtitle", "")}
            k = str(t.get("key") or r)
            # aniq mos: darhol. Tezlashtirilgan yoki shubhali: ikkita bo'lak bir xil qo'shiqni ko'rsatsagina
            skew = max(abs(m[0].get("timeskew", 1)), abs(m[0].get("frequencyskew", 1)))
            if skew <= 1e-3 or k in seen:
                return r
            seen[k] = r
    if failed and failed == len(sys.argv) - 1:
        sys.exit(1)
    return {}


print(json.dumps(asyncio.run(main()), ensure_ascii=False))

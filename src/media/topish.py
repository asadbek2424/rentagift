"""Videodagi qo'shiqni tanish. Tashqariga ovozning o'zi emas, faqat uning "barmoq izi" boradi.
Kirish: "aniq" yoki "taxmin", keyin wav bo'laklar. Chiqish: {"title","artist"} yoki {}.
Bo'laklar bir vaqtda tekshiriladi. Aniq mos kelgan bitta bo'lak yetarli; tezligi o'zgartirilgan
qo'shiqda esa kamida ikkita bo'lak bir xil javob berishi shart (yanglish qo'shiq chiqmasin)."""
import asyncio, json, sys
from collections import Counter
from shazamio import Shazam


async def main():
    strict, files = sys.argv[1] == "aniq", sys.argv[2:]
    votes, best, sure, failed = Counter(), {}, set(), 0
    gate = asyncio.Semaphore(4)

    async with Shazam() as s:
        async def one(f):
            async with gate:
                return await asyncio.wait_for(s.recognize(f), 12)

        for a in await asyncio.gather(*map(one, files), return_exceptions=True):
            if isinstance(a, BaseException):
                failed += 1
                print(type(a).__name__, str(a)[:200], file=sys.stderr)
                continue
            t, m = a.get("track") or {}, a.get("matches") or []
            if not t.get("title") or not m:
                continue
            r = {"title": t["title"], "artist": t.get("subtitle", "")}
            k = (r["title"].lower(), r["artist"].lower())
            votes[k] += 1
            best[k] = r
            if strict and max(abs(m[0].get("timeskew", 1)), abs(m[0].get("frequencyskew", 1))) <= 1e-3:
                sure.add(k)
    if failed and failed == len(files):
        sys.exit(1)
    for k, n in votes.most_common():
        if k in sure or n >= 2:
            return best[k]
    return {}


print(json.dumps(asyncio.run(main()), ensure_ascii=False))

# ARES miyasi (bosh sahifa)

- `brain.js` — sahna, shaderlar, animatsiya (egasining «Agent miyasi» prototipi) va jonli oqim qatlami
- `markup.ts`, `brain.css` — belgilash va uslub; `../home/Home.tsx` — bosh sahifa va menyu
- `live.js` — ARES bilan ulanish: `/api/miya`, `/api/miya/ask`, `/ws`
- `../../public/miya/models.js` — geometriya, `build_models.py` yaratgan (qo'lda tahrirlanmaydi)
- Server: `src/mind/miya.ts`

Litsenziya: Three.js — MIT, Manrope — OFL. Miya yuzasi — FreeSurfer `fsaverage5` (Fischl va boshqalar, 1999), nilearn paketidan;
nilearn uning litsenziyasini "unknown" deb ko'rsatadi — tijoriy ishlatishdan oldin FreeSurfer shartlarini tekshiring.
Yurak, miyacha va miya ustuni kod bilan yaratilgan.

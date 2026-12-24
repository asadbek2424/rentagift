/** Miya sahnasining belgilash qismi: id lar brain.js va live.js da ishlatiladi */
export const MARKUP = `
<div id="load">Miya yuklanmoqda…</div>
<canvas id="c" aria-label="Aylantirish va yaqinlashtirish mumkin bo‘lgan 3D miya va yurak"></canvas>
<div id="tags" aria-hidden="true"><svg></svg></div>
<div class="ui" id="side"><h1>ARES</h1><div id="regs"></div><p id="note">Katta nuqta bitta xotira.</p><button id="thought" hidden></button></div>
<div class="ui" id="acts"><button id="film">Kino</button><button id="split" aria-pressed="false">Ajratish</button><button id="color">Rang</button><button id="menu" aria-haspopup="true" aria-expanded="false">Menyu<b hidden></b></button></div>
<div class="ui" id="zoom"><button id="zin" aria-label="Yaqinlashtirish">+</button><button id="zout" aria-label="Uzoqlashtirish">−</button><button id="home" aria-label="Boshlang‘ich ko‘rinish">⌂</button></div>
<div class="ui" id="stat" data-s="idle" role="status"><i></i><span>Kutmoqda</span></div>
<div class="ui" id="card" hidden><button id="x" aria-label="Yopish">×</button><div id="cardb"></div></div>
<ol class="ui" id="feed" aria-label="Jonli oqim"></ol>
<form class="ui" id="ask"><input id="q" aria-label="Miyadan so‘rang" placeholder="Miyadan so‘rang" autocomplete="off"><button>So‘rash</button></form>
`;

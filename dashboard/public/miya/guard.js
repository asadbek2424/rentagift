// 3D ochilmasa, egasi bo'sh ekranga qarab qolmasin
setTimeout(function () {
  if (!window.AgentBrain) document.getElementById('load').textContent = 'Miya ochilmadi. Sahifani yangilang; takrorlansa, brauzeringiz 3D (WebGL) ni qo‘llamayotgan bo‘lishi mumkin.';
}, 15000);

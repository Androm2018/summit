// Home page motion: marquee, scroll reveals, gentle parallax. All optional; content works without it.
(() => {
  const land = document.getElementById('landing');
  if (!land) return;
  const hills = [['Ben Nevis','1,345 m'],['Ben Macdui','1,309 m'],['Braeriach','1,296 m'],['Cairn Toul','1,291 m'],['Ben Lawers','1,214 m'],['Lochnagar','1,156 m'],['Buachaille Etive Mòr','1,022 m'],['Ben Lomond','974 m'],['Scafell Pike','978 m'],['Helvellyn','950 m'],['Snowdon','1,085 m'],['Tryfan','917 m'],['Suilven','731 m'],['Stac Pollaidh','613 m']];
  const track = document.getElementById('hp-track');
  if (track) { const row = hills.map(([n, h]) => `<span>${n}<em>${h}</em></span>`).join(''); track.innerHTML = row + row; }

  const targets = land.querySelectorAll('.hp-word,.hp-wide,.hp-shot');
  if (!('IntersectionObserver' in window)) { targets.forEach(t => t.classList.add('in')); return; }
  const io = new IntersectionObserver(es => es.forEach(e => { if (e.isIntersecting) { e.target.classList.add('in'); io.unobserve(e.target); } }), { threshold: .15 });
  targets.forEach(t => io.observe(t));

  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const floats = [...land.querySelectorAll('.hp-float')];
  addEventListener('pointermove', e => {
    if (e.pointerType !== 'mouse' || !land.classList.contains('active')) return;
    const x = e.clientX / innerWidth - .5, y = e.clientY / innerHeight - .5;
    floats.forEach(f => { const d = +f.dataset.depth || 0; f.firstElementChild.style.transform = `translate3d(${-x * d}px,${-y * d}px,0)`; });
  }, { passive: true });
  const wide = land.querySelector('.hp-wide img');
  let ticking = false;
  addEventListener('scroll', () => {
    if (ticking || !wide) return; ticking = true;
    requestAnimationFrame(() => {
      const r = wide.parentElement.getBoundingClientRect();
      if (r.bottom > 0 && r.top < innerHeight) wide.style.transform = `translate3d(0,${(r.top - innerHeight) * -0.08 - 70}px,0)`;
      ticking = false;
    });
  }, { passive: true });
})();

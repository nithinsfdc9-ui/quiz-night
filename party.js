// The fun parts shared by the host and player screens: animals, jokes, confetti, counting scores and fanfares.
const Party = (() => {
  const calm = matchMedia('(prefers-reduced-motion: reduce)');
  const hash = s => [...String(s)].reduce((n, c) => (n * 31 + c.codePointAt(0)) >>> 0, 7);
  const pick = (list, n) => list[n % list.length];
  const ANIMALS = ['🦄', '🐙', '🦖', '🐸', '🦥', '🐧', '🦊', '🐼', '🦩', '🐢', '🦝', '🐝', '🦀', '🐨', '🦉', '🐳', '🦔', '🐯', '🦘', '🐷'];
  const animal = n => pick(ANIMALS, n); // n is the order players joined in

  // Headlines for the host screen. NAME becomes the player in first place.
  const HEADLINES = [
    'NAME is on top and will not stop talking about it',
    'Somebody check NAME for hidden earpieces',
    'All hail NAME, ruler of this one slide',
    'NAME is winning. Snacks are being renamed in their honour',
    'NAME has entered show-off mode',
    'Breaking news: NAME actually studied',
    'NAME is dancing. We can feel it',
    'Quick, somebody distract NAME',
  ];
  const TITLES = [
    ['Big brain energy', 'Certified show-off', 'Too powerful', 'Final boss'],
    ['Breathing down their neck', 'Silver and suspicious', 'So close it hurts', 'Plotting something'],
    ['Bronze and beautiful', 'Quietly dangerous', 'Here for the podium photo', 'Sneaking up'],
    ['One snack away from greatness', 'Warming up', 'Just off the podium, just off the couch'],
    ['Top five, call your mum', 'Hanging on with style', 'Built for the comeback'],
  ];
  const title = (rank, seed) => pick(TITLES[Math.min(rank, 5) - 1], seed);
  const headline = (name, seed) => pick(HEADLINES, seed).replace('NAME', () => name);

  // One line for a player's own phone.
  function cheer(rank, count, up, seed) {
    if (rank === 1) return pick(['You are first. Act natural.', 'Top spot! Wave to the little people.', 'Number one! Your trophy is imaginary but shiny.'], seed);
    if (up >= 3) return pick(['You are flying! Did you just wake up?', 'What a climb! Somebody call the lift company.'], seed);
    if (rank <= 3) return pick(['Podium position! Practise your pose.', 'So close to the top you can smell it.'], seed);
    if (rank === count) return pick(['Saving your energy for a legendary comeback.', 'Every hero movie starts like this.', 'You are lulling them into a false sense of security.'], seed);
    return pick(['Right in the mix. Sneaky.', 'Not first, but definitely the best looking.', 'The comeback starts now.', 'Stretch those thumbs, the next one is yours.'], seed);
  }

  let frame = 0;
  function confetti(amount = 140) {
    if (calm.matches) return;
    stop();
    const c = document.createElement('canvas'), x = c.getContext('2d');
    c.id = 'confetti';
    c.style.cssText = 'position:fixed;inset:0;width:100%;height:100%;pointer-events:none;z-index:9';
    c.width = innerWidth; c.height = innerHeight;
    document.body.append(c);
    const colours = ['#ff8a70', '#8fd3ff', '#ffd23f', '#d9b8ff', '#ffffff'];
    const bits = Array.from({ length: amount }, (_, i) => {
      const left = i % 2, power = 0.5 + Math.random() * 0.7;
      return { x: left ? 0 : c.width, y: c.height * 0.75, vx: (left ? 1 : -1) * power * c.width * 0.7 * Math.random(), vy: -power * c.height * 1.1, r: Math.random() * 6, spin: (Math.random() - 0.5) * 12, size: 6 + Math.random() * 8, colour: colours[i % 5] };
    });
    let last = performance.now();
    const start = last;
    (function draw(now) {
      const dt = Math.min(0.05, Math.max(0, (now - last) / 1000)); last = now;
      if (now - start > 5000) return stop();
      x.clearRect(0, 0, c.width, c.height);
      for (const b of bits) {
        b.vy += c.height * 0.9 * dt; b.vx *= 1 - 0.8 * dt; b.x += b.vx * dt; b.y += b.vy * dt; b.r += b.spin * dt;
        x.save(); x.translate(b.x, b.y); x.rotate(b.r); x.fillStyle = b.colour;
        x.fillRect(-b.size / 2, -b.size / 4, b.size, b.size / 2); x.restore();
      }
      frame = requestAnimationFrame(draw);
    })(last);
  }
  function stop() { cancelAnimationFrame(frame); document.getElementById('confetti')?.remove(); }

  // Counts every [data-to] number up from data-from.
  function count(root) {
    const cells = [...root.querySelectorAll('[data-to]')], start = performance.now(), ms = calm.matches ? 0 : 1400;
    (function step(now) {
      const k = ms ? Math.min(1, Math.max(0, (now - start) / ms)) : 1;
      cells.forEach(el => { el.textContent = Math.round(Number(el.dataset.from) + (el.dataset.to - el.dataset.from) * k).toLocaleString(); });
      if (k < 1 && cells.some(el => el.isConnected)) requestAnimationFrame(step);
    })(start);
  }

  // A short fanfare made in the browser, so there is no sound file to load.
  let audio = null;
  function fanfare(big) {
    try {
      audio = audio || new AudioContext();
      audio.resume();
      const notes = big ? [[523, 0], [523, .14], [523, .28], [698, .42], [880, .7], [784, .9], [1047, 1.1]] : [[392, 0], [523, .12], [659, .24], [784, .36], [659, .52], [784, .64]];
      notes.forEach(([hz, at], i) => {
        const o = audio.createOscillator(), v = audio.createGain(), t = audio.currentTime + 0.05 + at, long = i === notes.length - 1 ? 0.7 : 0.16;
        o.type = 'triangle'; o.frequency.value = hz;
        v.gain.setValueAtTime(0, t); v.gain.linearRampToValueAtTime(0.22, t + 0.02); v.gain.exponentialRampToValueAtTime(0.001, t + long);
        o.connect(v).connect(audio.destination); o.start(t); o.stop(t + long);
      });
    } catch { /* no sound available: the rest of the party goes on */ }
  }
  return { hash, animal, title, headline, cheer, confetti, stop, count, fanfare };
})();

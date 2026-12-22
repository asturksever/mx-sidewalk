// The panel as a bottom sheet on phones, shared by the sidewalk map and the gap map. The map comes first: the sheet
// starts folded to a strip (the switch between the maps, or the selected street's card) and the rest slides up on a
// swipe or a tap. Wide screens show the whole panel down the left edge and ignore all of this.
//
// The sheet is laid out at its full height and slid down with a transform, so what a swipe reveals is already there
// and follows the finger. `shown` is how many of its pixels are on screen: `peek()` folded, all of them open.
const OPEN_AFTER = 6; // px a finger travels before it counts as a drag, not a tap
const COMMIT = 72; // px of travel, momentum included, that opens or folds the sheet
const SPRING = (2 * Math.PI) / 0.35; // critically damped, settling in about a third of a second
const GAP = 12; // px under the last thing on the folded strip

// Where a flick would come to rest, as a scroll does: px from px/s.
const glide = (speed) => (speed / 1000) * (0.998 / 0.002);

// `peekAt()` names the last element the folded strip shows. A panel without a street card (`#selected`) is fine. `onDismiss` runs when a folded street card is swiped away,
// `onChange` when the visitor opens or folds the sheet.
export function initSheet({ phone, panel = document.getElementById('panel'), peekAt, onDismiss, onChange }) {
  const selected = document.getElementById('selected');
  const toggle = document.getElementById('sheet-toggle');
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  let folded = true;
  let shown = 0;
  let frame = 0;
  let drag = null;

  const last = () => (!selected || selected.hidden ? peekAt() : selected.querySelector('.sel-actions'));
  const safeArea = () => parseFloat(getComputedStyle(panel).getPropertyValue('padding-bottom')) - GAP || 0;
  const fromTop = (el, side) => el.getBoundingClientRect()[side] - panel.getBoundingClientRect().top + panel.scrollTop;
  const peek = () => Math.min(panel.offsetHeight, Math.round(fromTop(last(), 'bottom') + GAP + safeArea()));
  const target = () => (folded ? peek() : panel.offsetHeight);

  function draw() {
    panel.style.transform = `translateY(${(panel.offsetHeight - shown).toFixed(1)}px)`;
  }
  // What sits below the edge of the screen is out of reach of the keyboard and screen readers too.
  function reach(all) {
    const edge = all ? Infinity : fromTop(last(), 'bottom') - 1;
    for (const el of [...panel.children, ...(selected?.children ?? [])]) el.inert = !el.hidden && fromTop(el, 'top') > edge;
  }
  function stop() {
    cancelAnimationFrame(frame);
    frame = 0;
  }
  function settle() {
    stop();
    shown = target();
    draw();
    reach(!folded);
  }
  // From wherever the sheet is now, at the speed the finger left it.
  function glideTo(speed = 0) {
    stop();
    if (!phone.matches) return;
    if (reduced.matches) return settle();
    reach(true);
    const end = target();
    const a = shown - end;
    const b = speed + SPRING * a;
    const start = performance.now();
    const step = (now) => {
      const t = Math.max(0, now - start) / 1000;
      const left = (a + b * t) * Math.exp(-SPRING * t);
      if (t > 1 || (t > 0.1 && Math.abs(left) < 0.5)) return settle();
      shown = Math.min(panel.offsetHeight, end + left);
      draw();
      frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
  }

  function setFolded(next, speed = 0) {
    const changed = folded !== next;
    folded = next;
    panel.classList.toggle('collapsed', folded);
    toggle.setAttribute('aria-expanded', String(!folded));
    toggle.setAttribute('aria-label', folded ? 'Show details' : 'Hide details');
    if (folded) panel.scrollTop = 0;
    glideTo(speed);
    if (changed && phone.matches) onChange?.();
  }

  // --- Taps ---
  toggle.addEventListener('click', (e) => {
    e.stopPropagation();
    setFolded(!folded);
  });
  panel.addEventListener('click', (e) => {
    if (phone.matches && folded && !e.target.closest('button, a, input, label')) setFolded(false);
  });
  // A drag that starts on a button or link can end in a click; that click is not meant.
  let draggedAt = -Infinity;
  panel.addEventListener(
    'click',
    (e) => {
      if (performance.now() - draggedAt > 400) return;
      draggedAt = -Infinity;
      e.stopPropagation();
      e.preventDefault();
    },
    true,
  );

  // --- Drags ---
  // Folded, any vertical drag moves the sheet. Open, the grab bar does, and so does pulling the content down once it
  // is scrolled to its top; otherwise the content scrolls.
  panel.addEventListener(
    'touchstart',
    (e) => {
      if (!phone.matches || e.touches.length !== 1) return void (drag = null);
      const { clientX: x, clientY: y } = e.touches[0];
      drag = { x, y, from: shown, on: false, wasFolded: folded, trail: [[e.timeStamp, y]] };
    },
    { passive: true },
  );
  panel.addEventListener(
    'touchmove',
    (e) => {
      if (!drag) return;
      const { clientX, clientY } = e.touches[0];
      const dy = clientY - drag.y;
      if (!drag.on) {
        const dx = Math.abs(clientX - drag.x);
        if (Math.max(dx, Math.abs(dy)) < OPEN_AFTER) return;
        const mine = folded || e.target.closest('#sheet-toggle') || (dy > 0 && panel.scrollTop <= 0);
        if (dx > Math.abs(dy) || !mine || !e.cancelable) return void (drag = null);
        stop();
        reach(true);
        // Start from here, so the sheet does not jump by the distance it took to tell a drag from a tap.
        drag = { ...drag, on: true, y: clientY, from: shown, low: peek() };
      }
      e.preventDefault();
      drag.trail.push([e.timeStamp, clientY]);
      if (drag.trail.length > 6) drag.trail.shift();
      const want = drag.from + drag.y - clientY;
      const under = drag.low - want;
      // Below the strip there is only a street card to put away; without one the sheet resists.
      const resist = under > 0 && !(drag.wasFolded && selected && !selected.hidden);
      shown = Math.min(panel.offsetHeight, resist ? drag.low - under / (1 + under / 40) : Math.max(0, want));
      draw();
    },
    { passive: false },
  );
  function release(e) {
    const d = drag;
    drag = null;
    if (!d?.on) return;
    draggedAt = performance.now();
    if (e.type === 'touchcancel') return glideTo();
    const recent = d.trail.filter(([t]) => e.timeStamp - t < 100);
    const [t0, y0] = recent[0] ?? [0, 0];
    const [t1, y1] = recent.at(-1) ?? [0, 0];
    const speed = t1 > t0 ? ((y0 - y1) / (t1 - t0)) * 1000 : 0;
    const rest = shown + glide(speed);
    if (d.wasFolded && selected && !selected.hidden && rest < d.low / 2) return onDismiss();
    // A flick, or a slow drag of COMMIT px, is enough to change it; less and the sheet goes back.
    const commit = Math.min(COMMIT, (panel.offsetHeight - d.low) / 2);
    setFolded(d.wasFolded ? rest < d.low + commit : rest < panel.offsetHeight - commit, speed);
  }
  panel.addEventListener('touchend', release);
  panel.addEventListener('touchcancel', release);

  // The panel grows and shrinks as figures, fonts and the More layers fold come and go; keep it in place.
  function place() {
    if (!phone.matches) {
      stop();
      panel.style.transform = '';
      reach(true);
    } else if (drag?.on || frame) draw();
    else settle();
  }
  new ResizeObserver(place).observe(panel);
  phone.addEventListener('change', place);
  setFolded(true);
  place();

  return {
    // Folds to the strip, which is the selected street's card while there is one.
    fold: () => setFolded(true),
    // Call after what the strip shows has changed.
    refresh: () => {
      if (phone.matches && !drag?.on && (folded || frame) && Math.abs(target() - shown) >= 1) glideTo();
    },
    // How much of the screen the sheet covers once it has settled.
    height: () => target(),
  };
}

// Brings a tapped point out from under the sheet or the search bar.
export function keepInSight(map, point, sheet, duration) {
  const top = document.getElementById('bar').getBoundingClientRect().bottom + 24;
  const bottom = map.getContainer().clientHeight - sheet.height() - 24;
  const dy = point.y > bottom ? point.y - bottom : point.y < top ? point.y - top : 0;
  if (dy) map.panBy([0, dy], { duration });
}

// Landing pages on phones: a section marked data-fold shows only its heading until it is tapped, so the page can be
// skimmed. Wide screens, and phones without this script, show every section in full.
const phone = matchMedia('(max-width: 720px)');
const sections = [...document.querySelectorAll('section[data-fold]')];

function setOpen(section, open) {
  section.classList.toggle('open', open);
  section.querySelector('.fold-button')?.setAttribute('aria-expanded', String(open));
}

// Opens the folded section an element is in, if there is one. Call before scrolling to it.
export function reveal(el) {
  const section = el?.closest('section[data-fold]');
  if (section) setOpen(section, true);
}

for (const section of sections) {
  // Everything beside the heading, at each level up to the section.
  for (let el = section.querySelector('h2'); el !== section; el = el.parentElement) {
    for (const other of el.parentElement.children) if (other !== el) other.classList.add('fold-rest');
  }
}

// The heading holds a button only while it folds something.
function apply() {
  for (const section of sections) {
    const h2 = section.querySelector('h2');
    const button = h2.querySelector('.fold-button');
    section.classList.toggle('fold', phone.matches);
    if (phone.matches && !button) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'fold-button';
      b.append(...h2.childNodes);
      b.addEventListener('click', () => setOpen(section, !section.classList.contains('open')));
      h2.append(b);
      setOpen(section, section.classList.contains('open'));
    } else if (!phone.matches && button) button.replaceWith(...button.childNodes);
  }
}
apply();
phone.addEventListener('change', apply);

// A link into a folded section opens it first, so the browser scrolls to the right place.
const target = (hash) => document.getElementById(decodeURIComponent(hash.slice(1)));
document.addEventListener('click', (e) => {
  const a = e.target.closest?.('a[href*="#"]');
  if (a && a.hash.length > 1 && a.pathname === location.pathname) reveal(target(a.hash));
});
addEventListener('hashchange', () => reveal(target(location.hash)));
// The page got shorter after the browser may already have scrolled to the address's section. Once every script has
// filled in its lists, go there again.
document.addEventListener('DOMContentLoaded', () => {
  if (!phone.matches || location.hash.length < 2) return;
  const el = target(location.hash);
  reveal(el);
  el?.scrollIntoView({ behavior: 'instant' });
});

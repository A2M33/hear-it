// Turns the screen reader's walk into a list of problems. Pure: no browser, no I/O.

export const SEVERITIES = ['high', 'medium', 'low'];

const CONTROL_ROLES = new Set([
  'button', 'link', 'textbox', 'searchbox', 'combobox', 'checkbox', 'radio', 'switch',
  'slider', 'spinbutton', 'listbox', 'menuitem', 'menuitemcheckbox', 'menuitemradio', 'tab', 'option',
]);
const FIELD_ROLES = new Set(['textbox', 'searchbox', 'combobox', 'checkbox', 'radio', 'switch', 'slider', 'spinbutton', 'listbox']);
const IMAGE_ROLES = new Set(['image', 'img']);
const VAGUE_LINKS = new Set([
  'click here', 'here', 'read more', 'more', 'learn more', 'link', 'this', 'details', 'more info',
  'continue', 'go', 'click', 'this link', 'see more', 'view more', 'mehr', 'hier', 'weiterlesen',
]);
const FILENAME_RE = /\.(png|jpe?g|gif|svg|webp|avif|bmp|ico)\b/i;
const GENERIC_IMAGE_RE = /^(img|image|photo|picture|pic|graphic|icon|logo|dsc|screenshot|banner)[\s_-]*\d*$/i;

export function roleOf(phrase) {
  if (!phrase) return '';
  return phrase.split(', ')[0].trim();
}

function heading(phrase) {
  const m = /^heading(?:, (.*))?, level (\d)$/.exec(phrase || '');
  return m ? { text: (m[1] || '').trim(), level: Number(m[2]) } : null;
}

function isStructural(step) {
  const p = step.phrase || '';
  return !p || p.startsWith('end of ') || p === 'document';
}

function finding(severity, rule, title, detail, fix, stepIdx, step) {
  return {
    severity, rule, title, detail, fix,
    steps: stepIdx == null ? [] : [].concat(stepIdx),
    selector: step?.selector || '',
    html: step?.html || '',
  };
}

export function findProblems(steps, meta = {}) {
  const out = [];

  // Controls, fields and images with no accessible name.
  steps.forEach((s, i) => {
    if (s.nodeType !== 'element') return;
    const role = roleOf(s.phrase);
    const unnamed = s.name === '' || (s.name == null && s.phrase === role);
    if (!unnamed) return;
    if (IMAGE_ROLES.has(role)) {
      out.push(finding('high', 'image-no-name', 'Image has no text alternative',
        `The screen reader only says "${s.phrase}". The user has no idea what the picture shows.`,
        'Add alt text that says what the image shows. If it is decoration only, use alt="" so it is skipped.', i, s));
    } else if (FIELD_ROLES.has(role)) {
      out.push(finding('high', 'field-no-name', `Form field (${role}) has no label`,
        `The screen reader says "${s.phrase}" and nothing about what to enter.`,
        'Connect a visible <label for="..."> to the field, or wrap the field in the label. aria-label works when there is no room for a visible label.', i, s));
    } else if (CONTROL_ROLES.has(role)) {
      out.push(finding('high', 'control-no-name', `${role[0].toUpperCase() + role.slice(1)} has no name`,
        `The screen reader says "${s.phrase}" and nothing else. Icon-only controls are the usual cause.`,
        role === 'link'
          ? 'Put text inside the link, or give the icon inside it alt text, or add aria-label.'
          : 'Put text inside the button, or add aria-label="..." that says what it does. Mark the icon svg aria-hidden="true".', i, s));
    }
  });

  // Images whose name is a file name or a generic word.
  steps.forEach((s, i) => {
    if (!IMAGE_ROLES.has(roleOf(s.phrase)) || !s.name) return;
    if (FILENAME_RE.test(s.name) || GENERIC_IMAGE_RE.test(s.name)) {
      out.push(finding('medium', 'image-bad-name', 'Image text alternative is not useful',
        `The screen reader says "${s.phrase}".`,
        'Replace the alt text with a short description of what the image shows or does.', i, s));
    }
  });

  // Empty headings.
  steps.forEach((s, i) => {
    const h = heading(s.phrase);
    if (h && !h.text) {
      out.push(finding('medium', 'heading-empty', `Empty heading (level ${h.level})`,
        `The screen reader announces "${s.phrase}" with no text.`,
        'Remove the empty heading element, or put the heading text inside it.', i, s));
    }
  });

  // Heading structure.
  const headings = steps.map((s, i) => ({ i, s, h: heading(s.phrase) })).filter((x) => x.h && x.h.text);
  // A partial walk (--max, --start) may not reach the h1 or main, so the DOM has the last word.
  if (!headings.some((x) => x.h.level === 1) && !meta.hasH1) {
    out.push(finding('medium', 'no-h1', 'Page has no level 1 heading',
      'Screen reader users jump by headings to understand a page. Without an h1 there is no clear starting point.',
      'Mark the main title of the page as <h1>.', null, null));
  }
  let prev = 0;
  for (const x of headings) {
    if (prev && x.h.level > prev + 1) {
      out.push(finding('low', 'heading-skip', `Heading level jumps from ${prev} to ${x.h.level}`,
        `"${x.h.text}" is level ${x.h.level} right after a level ${prev} heading, so it sounds like a section is missing.`,
        `Use h${prev + 1} here, and style it with CSS if it should look smaller.`, x.i, x.s));
    }
    prev = x.h.level;
  }

  // Landmarks.
  if (steps.length && !steps.some((s) => roleOf(s.phrase) === 'main') && !meta.hasMain) {
    out.push(finding('medium', 'no-main', 'Page has no main landmark',
      'Screen reader users cannot jump straight to the content and have to listen through everything before it.',
      'Wrap the main content in <main>.', null, null));
  }

  // Vague or repeated link names.
  const links = new Map();
  steps.forEach((s, i) => {
    if (roleOf(s.phrase) !== 'link' || !s.name) return;
    const key = s.name.toLowerCase().replace(/[^\p{L}\p{N} ]/gu, '').trim();
    if (!links.has(key)) links.set(key, []);
    links.get(key).push({ i, s });
  });
  for (const [key, list] of links) {
    const hrefs = new Set(list.map((x) => x.s.href).filter(Boolean));
    if (VAGUE_LINKS.has(key)) {
      out.push(finding('medium', 'link-vague', `Link text "${list[0].s.name}" says nothing on its own`,
        `${list.length === 1 ? 'One link is' : `${list.length} links are`} called "${list[0].s.name}". Screen reader users often list all links on a page, and then this text means nothing.`,
        'Make the link text say where it goes, for example "Read more about pricing", or add the context with aria-label.', list.map((x) => x.i), list[0].s));
    } else if (list.length > 1 && hrefs.size > 1) {
      out.push(finding('low', 'link-duplicate', `${list.length} links called "${list[0].s.name}" go to different pages`,
        'In the screen reader\'s list of links they sound the same, so users cannot tell them apart.',
        'Give each link a name that is unique on the page.', list.map((x) => x.i), list[0].s));
    }
  }

  // Reading order jumps back up in the same column.
  const content = steps.map((s, i) => ({ s, i })).filter(({ s }) =>
    !isStructural(s) && s.rect && s.rect.h > 0 && s.rect.w > 0 && !s.pinned);
  let jumps = 0;
  for (let k = 1; k < content.length && jumps < 5; k++) {
    const a = content[k - 1].s.rect;
    const b = content[k].s.rect;
    if (b.y + b.h > a.y + 4) continue; // next item must sit fully above the previous one
    const overlap = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
    if (overlap < 0.5 * Math.min(a.w, b.w)) continue;
    const contains = (o, p) => o.x <= p.x && o.y <= p.y && o.x + o.w >= p.x + p.w && o.y + o.h >= p.y + p.h;
    if (contains(a, b) || contains(b, a)) continue;
    jumps++;
    const s = content[k].s;
    out.push(finding('low', 'order-jump', 'Reading order jumps back up the page',
      `After "${content[k - 1].s.phrase}" the screen reader goes up to "${s.phrase}", which sits ${Math.round(a.y - b.y)}px higher on screen. Sighted and blind users meet the content in different orders.`,
      'Make the HTML order match the visual order. CSS order, flex-direction: *-reverse, grid placement or absolute positioning usually cause this.', content[k].i, s));
  }

  // Page-level checks.
  if (!meta.lang) {
    out.push(finding('medium', 'no-lang', 'Page language is not set',
      'Without <html lang>, the screen reader guesses the language and may read the text with the wrong voice and pronunciation.',
      'Add lang to the html element, for example <html lang="en">.', null, null));
  }
  if (!meta.title) {
    out.push(finding('low', 'no-title', 'Page has no title',
      'The title is the first thing a screen reader says when the page opens and when switching tabs.',
      'Add a <title> that names the page.', null, null));
  }
  for (const f of meta.hiddenFocusables || []) {
    out.push(finding('high', 'hidden-focusable', 'Visible control is hidden from the screen reader',
      'It sits inside aria-hidden="true", so keyboard users can tab to it but the screen reader says nothing about it.',
      'Remove aria-hidden from the container, or take the control out of the tab order (tabindex="-1" or inert) if it really is hidden.', null, f));
  }

  const rank = (f) => SEVERITIES.indexOf(f.severity);
  return out.sort((a, b) => rank(a) - rank(b) || (a.steps[0] ?? 1e9) - (b.steps[0] ?? 1e9));
}

// The virtual screen reader is chattier than NVDA, JAWS or VoiceOver in browse mode: it
// announces leaving every list item, link or paragraph, and reads a link's text again as a
// separate item after "link, <text>". Real screen readers do neither, so drop those steps.
const QUIET_ENDS = new Set(['listitem', 'link', 'button', 'paragraph', 'heading', 'cell', 'gridcell', 'columnheader', 'rowheader', 'row', 'generic', 'group', 'strong', 'emphasis', 'code', 'mark', 'term', 'definition', 'blockquote', 'figure', 'caption', 'option', 'menuitem', 'tab']);

export function condense(steps) {
  const out = [];
  for (const s of steps) {
    const p = s.phrase || '';
    if (p.startsWith('end of ') && QUIET_ENDS.has(roleOf(p.slice(7)))) continue;
    const prev = out.at(-1);
    if (prev && s.nodeType === 'text' && prev.name && p.trim() === prev.name) continue;
    out.push(s);
  }
  return out;
}

// The badge text shown on a frame. One problem per step is enough for the video.
export function problemByStep(findings) {
  const map = new Map();
  for (const f of findings) {
    for (const i of f.steps) if (!map.has(i)) map.set(i, f.title);
  }
  return map;
}

export function exceeds(findings, failOn) {
  if (!failOn || failOn === 'none') return false;
  const limit = SEVERITIES.indexOf(failOn);
  if (limit < 0) throw new Error(`--fail-on must be high, medium, low or none (got "${failOn}")`);
  return findings.some((f) => SEVERITIES.indexOf(f.severity) <= limit);
}

# The checks

Every rule works from what the screen reader actually announced, plus a few DOM facts
(page language, title, h1/main presence, focusable elements inside `aria-hidden`).

| Rule | Severity | Fires when | Why a screen reader user cares |
|---|---|---|---|
| `control-no-name` | high | a button, link, tab, menu item or option is announced with no name ("button") | they hear that something is clickable, not what it does |
| `image-no-name` | high | an `img` with no `alt` is announced as just "image" | the picture is there but says nothing; `alt=""` hides decoration instead |
| `field-no-name` | high | a textbox, checkbox, combobox etc. has no label; a placeholder does not count | they do not know what to type |
| `hidden-focusable` | high | a visible link, button or field sits inside `aria-hidden="true"` | Tab lands on it, the screen reader stays silent |
| `image-bad-name` | medium | alt text is a file name (`IMG_4031.jpg`) or a generic word (`image`, `photo 3`) | worse than nothing: it costs time and says nothing |
| `link-vague` | medium | link text is "Read more", "Click here", "Learn more", "here"… | users pull up a list of all links; ten "Read more" entries are useless |
| `heading-empty` | medium | a heading with no text | announced as "heading, level 2" and nothing |
| `no-h1` | medium | no level 1 heading on the page | jumping by headings is the most common way to skim |
| `no-main` | medium | no `<main>` / `role="main"` | no way to skip straight to the content |
| `no-lang` | medium | `<html>` has no `lang` | the wrong voice reads the text, with the wrong pronunciation |
| `heading-skip` | low | level jumps by more than one (h1 → h4) | sounds like a section is missing |
| `link-duplicate` | low | several links share a name but go to different places | in the links list they sound the same |
| `order-jump` | low | the next item read sits entirely above the previous one in the same column | sighted and blind users get the content in different orders |
| `no-title` | low | no `<title>` | the first thing announced when the page opens |

## False positives to check before reporting

- `order-jump`: a visually hidden "skip link" or an off-canvas element can trigger it.
  Look at the frame at that time stamp before blaming the layout.
- `link-vague`: fine if the link has an `aria-label` with context; then the announced
  name is the label and the rule does not fire. If it fires, the label is missing.
- `no-h1` / `no-main` with `--start`: these come from the whole page's DOM, not the part
  you read, so they are real page-level issues, but say they are outside the component.
- Sites built from web components: the DOM checks look inside open shadow roots, not
  closed ones.

## Verbosity

By default hear-it drops two kinds of announcements real screen readers do not make in
browse mode: "end of" for small elements (list item, link, button, paragraph, cell…) and a
link's text read a second time as a separate item. Landmark, list, table, form and
dialog ends stay. `--verbosity full` keeps everything the virtual screen reader said.

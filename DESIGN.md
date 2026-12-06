# GroupShare Pro — Design System

Product: Chrome side-panel tool (≈360–480px wide) for organizing the sharing of a Facebook post (the user's own, a Page's or another person's) into many groups.
Audience: small-business owners and community managers doing the same share repeatedly.
Highest-value action: **share the current post to the next group, then record the result.**

Reference: Vercel's design language (from the awesome-design-md catalog description only, its DESIGN.md was not read) used as inspiration for restraint: neutral surfaces, one accent, hairline borders, dense but calm. Everything below is defined for this project.

## Color tokens (from the spec palette)

| Token | Light | Dark | Role |
|---|---|---|---|
| `--color-bg` | #F8FAFC | #0B1120 | Panel background |
| `--color-surface` | #FFFFFF | #111827 | Cards, inputs, list rows |
| `--color-text` | #0F172A | #E2E8F0 | Body text |
| `--color-muted` | #64748B | #94A3B8 | Secondary text, labels |
| `--color-border` | #E2E8F0 | #1F2937 | Hairlines |
| `--color-primary` | #2563EB | #3B82F6 | The one action per region |
| `--color-primary-dark` | #1D4ED8 | #2563EB | Primary hover/active |
| `--color-success` | #16A34A | #22C55E | Submitted |
| `--color-warning` | #D97706 | #F59E0B | Awaiting user, pending approval, duplicates |
| `--color-danger` | #DC2626 | #F87171 | Failed, destructive actions |
| `--focus-ring` | 0 0 0 3px rgb(37 99 235 / .35) | same | Keyboard focus |

Status is never color-only: every badge has a dot **and** a text label.

## Typography
`Inter, system-ui, "Segoe UI", Arial, sans-serif` (Inter only when installed locally: no remote fonts in an extension).

| Use | Size / weight / line height |
|---|---|
| Page title | 18px / 650 / 1.3 |
| Section title | 13px / 600 / 1.4, uppercase muted, letter-spacing .04em |
| Body | 14px / 400 / 1.5 |
| Small / meta | 12px / 400 / 1.4 |
| Metric number | 22px / 650, tabular numerals |

## Spacing, radius, elevation
- Spacing scale: `--space-1` 4px · `-2` 8 · `-3` 12 · `-4` 16 · `-5` 20 · `-6` 24 · `-8` 32.
- Panel padding 16px; gaps between cards 12px; inside cards 12–16px.
- Radius: `--radius-sm` 6px (inputs, buttons, badges) · `--radius-md` 10px (cards). No pills except badges.
- Elevation: borders only. One shadow (`--shadow-sm`) for the sticky header and the toast.

## Layout
- Sticky header: logo + title + connection chip; under it a horizontally scrolling tab nav (Home, Share, Groups, Presets, History, Settings).
- Content is a single column. Metrics are a 2-col grid (<400px) or 3-col.
- Share flow is a 3-step stepper (Post → Groups → Review) followed by the Progress screen.
- Lists replace tables: the panel is too narrow for columns. Each row: primary text, meta line, trailing control.

## Components & states
- **Button**: primary / secondary / ghost / danger. Min height 36px (touch-friendly). Hover darkens, `:focus-visible` shows the ring, `:disabled` 50% opacity + `not-allowed`.
- **Input / textarea / select**: always a visible `<label>`, help text below in muted 12px, error text in danger with `aria-invalid`.
- **Badge**: dot + label, tinted background at ~12% alpha of its status color.
- **Card**: surface + 1px border + radius-md.
- **Empty state**: one sentence of what's missing + the single action that fixes it.
- **Toast**: bottom, `role="status"`, auto-hides after 3s.

## Motion
None beyond 120ms color transitions. Respect `prefers-reduced-motion` (transitions off).

## Do / Don't
- Do: one primary button per screen region. Don't: two blue buttons side by side.
- Do: say "Submitted" (Facebook accepted it). Don't: say "Published" or "Posted": we can't verify visibility.
- Do: escape all user and Facebook text before rendering. Don't: use `innerHTML` with raw values.

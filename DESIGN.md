# PlayBookings design rules

First Presbyterian Church of Hollywood first.
Audience: LA basketball pickup crews, not athletic directors booking six months out.

These are taste and product rules for UI. The machine-enforced token contract lives in `docs/design-system/`.

## Quality bar
- Aim for Linear's website or Apple Notes: simple purpose, architecture, design, implementation.
- Aesthetics are part of the product, not a veneer. Have a point of view. No zombie UI.
- If a screen needs taglines or helper text to make sense, fix the layout instead.
- Lock tokens (color, spacing, type sizes) before generating or editing UI.
- Compare against best-in-class references, then aggressively delete.
- Motivated Move: every visual element must orient the user, communicate state, or reduce friction. If it only exists to look flashy, cut it.

## Do not
- No Instrument Serif with tight or negative kerning.
- No italic emphasis, tags, section numbering, code breadcrumbs, or monospace eyebrows (e.g. `// 01 — OVERVIEW`) above headers or cards.
- No dividers, bordered containers, card-inside-card grids, or "fingernail" tabs. Use whitespace and typographic hierarchy.
- No multiple color shades and opacities.
- No over-detailed diagrams or decorative animation.
- No pure black (#000000) for text or backgrounds.
- No more than three colors.
- No columns in mobile menus, no decorative numbers on the UI.
- No generic FAQ walls, heavy chips, or the same warning in several places.
- No empty or stale availability state when synced open windows exist.
- No instant-booking language on a request-only venue.
- No fake urgency, scarcity, countdowns, viewer counts, or invented activity. Never.
- No context leakage: internal database, taxonomy, backend, or prompt wording in user-facing copy.
- No pulsing badges or fake telemetry (`ACTIVE`, `LIVE`, `VERIFIED` on static states). Only badge non-default or in-flight states.
- No generic purple, indigo, or aurora gradients where clean neutrals plus one deliberate brand accent work better.
- No emoji decoration in headers, nav, or controls. Use consistent single-weight icons, only when functional.
- No performative marketing copy (Elevate, Supercharge, Seamless, etc.) or redundant hint text beside self-explanatory buttons.
- No second-order "tasteful AI" overcorrection (oatmeal `#FBF9F5`, editorial serif + mono, terracotta).

## Do
- Generous spacing first. If it feels off, fix the spacing.
- Short copy: paragraphs of two sentences or less.
- Hero: one value-prop heading, a short explanation, a court-in-action visual, one CTA.
- One primary CTA. On long surfaces, a CTA at least every two screens.
- Default a booking to 1 hour, with 2 hours one tap away. End time follows start and stays inside the open window.
- Show synced open windows on the venue page, not only in search.
- Short, shareable, resumable URLs (date, start, end) that paste well into a group chat.
- Interactions feel instant (target 100ms). Three steps or fewer. No product tours.
- Say the entrance, parking, and insurance rules once, in plain English.
- On a bounce or abandon, ask why in a simple modal instead of a dead end.

## Product rules
- State whether a venue is request-to-book or instant, and never imply the other.
- Promise only response times we measure and keep.
- State only insurance requirements the venue has confirmed in writing. Present single-event coverage as an option to explore, without promising that a particular policy qualifies.

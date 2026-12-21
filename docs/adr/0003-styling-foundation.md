# Styling foundation: Tailwind v4, shadcn/ui, dark on screen

The UI is styled with Tailwind CSS v4, with every colour, spacing step and type size defined once as design tokens, and built from shadcn/ui components copied into the repo and themed from those tokens. The screen is **always dark**: there is no light theme and no following the system setting. Paper is the exception: printed bench sheets (mix, shape, bake) get their own black-on-white print styles. The look is plain and practical (neutral greys, one amber accent, status colours always paired with an icon or word), with two densities from the same tokens: compact for desktop admin pages, large-touch (44 px targets, 18 px text) for tablet production pages.

## Considered Options

- **CSS Modules or plain global CSS** instead of Tailwind: no dependency, but more files and drifting values for a single developer working with coding agents.
- **MUI or Mantine** instead of shadcn/ui: faster to start, but they bring their own visual language and are hard to make dense.
- **Light, or light and dark:** light reads better under bright bakery lighting, and supporting both doubles every colour decision. Dark-only was chosen deliberately; production pages compensate with stronger contrast and larger text.

## Consequences

- A light theme can be added later by giving the existing tokens a second set of values; nothing outside the token file should hard-code a colour.
- Anything printed must be checked in print preview, since screen styles never apply to paper.

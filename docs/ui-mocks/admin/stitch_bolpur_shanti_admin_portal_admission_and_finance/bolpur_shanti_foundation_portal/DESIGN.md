---
name: Bolpur Shanti Foundation Portal
colors:
  surface: '#f8faf9'
  surface-dim: '#d8dada'
  surface-bright: '#f8faf9'
  surface-container-lowest: '#ffffff'
  surface-container-low: '#f2f4f3'
  surface-container: '#eceeed'
  surface-container-high: '#e6e9e8'
  surface-container-highest: '#e1e3e2'
  on-surface: '#191c1c'
  on-surface-variant: '#3f4947'
  inverse-surface: '#2e3131'
  inverse-on-surface: '#eff1f0'
  outline: '#6f7978'
  outline-variant: '#bfc8c7'
  surface-tint: '#296864'
  primary: '#004743'
  on-primary: '#ffffff'
  primary-container: '#1e5f5b'
  on-primary-container: '#99d7d1'
  inverse-primary: '#94d2cc'
  secondary: '#4f6260'
  on-secondary: '#ffffff'
  secondary-container: '#d2e7e4'
  on-secondary-container: '#556866'
  tertiary: '#61321e'
  on-tertiary: '#ffffff'
  tertiary-container: '#7d4833'
  on-tertiary-container: '#ffbca3'
  error: '#ba1a1a'
  on-error: '#ffffff'
  error-container: '#ffdad6'
  on-error-container: '#93000a'
  primary-fixed: '#b0eee8'
  primary-fixed-dim: '#94d2cc'
  on-primary-fixed: '#00201e'
  on-primary-fixed-variant: '#05504c'
  secondary-fixed: '#d2e7e4'
  secondary-fixed-dim: '#b6cbc8'
  on-secondary-fixed: '#0c1f1d'
  on-secondary-fixed-variant: '#384a48'
  tertiary-fixed: '#ffdbce'
  tertiary-fixed-dim: '#feb69b'
  on-tertiary-fixed: '#351002'
  on-tertiary-fixed-variant: '#6b3925'
  background: '#f8faf9'
  on-background: '#191c1c'
  surface-variant: '#e1e3e2'
typography:
  headline-lg:
    fontFamily: Plus Jakarta Sans
    fontSize: 36px
    fontWeight: '700'
    lineHeight: 44px
    letterSpacing: -0.02em
  headline-lg-mobile:
    fontFamily: Plus Jakarta Sans
    fontSize: 28px
    fontWeight: '700'
    lineHeight: 36px
    letterSpacing: -0.02em
  headline-md:
    fontFamily: Plus Jakarta Sans
    fontSize: 24px
    fontWeight: '600'
    lineHeight: 32px
    letterSpacing: -0.015em
  headline-sm:
    fontFamily: Plus Jakarta Sans
    fontSize: 20px
    fontWeight: '600'
    lineHeight: 28px
    letterSpacing: -0.01em
  title-md:
    fontFamily: Plus Jakarta Sans
    fontSize: 16px
    fontWeight: '600'
    lineHeight: 24px
  body-lg:
    fontFamily: Inter
    fontSize: 16px
    fontWeight: '400'
    lineHeight: 24px
  body-md:
    fontFamily: Inter
    fontSize: 14px
    fontWeight: '400'
    lineHeight: 20px
  body-sm:
    fontFamily: Inter
    fontSize: 12px
    fontWeight: '400'
    lineHeight: 16px
  label-lg:
    fontFamily: Inter
    fontSize: 14px
    fontWeight: '500'
    lineHeight: 20px
  label-md:
    fontFamily: Inter
    fontSize: 12px
    fontWeight: '600'
    lineHeight: 16px
    letterSpacing: 0.02em
  label-sm:
    fontFamily: Inter
    fontSize: 11px
    fontWeight: '600'
    lineHeight: 14px
    letterSpacing: 0.03em
rounded:
  sm: 0.125rem
  DEFAULT: 0.25rem
  md: 0.375rem
  lg: 0.5rem
  xl: 0.75rem
  full: 9999px
spacing:
  gutter: 1rem
  margin: 1.5rem
  space-xs: 0.25rem
  space-sm: 0.5rem
  space-md: 1rem
  space-lg: 1.5rem
  space-xl: 2rem
---

## Brand & Style

This design system establishes a high-trust, calm, and dignified administrative portal for Bolpur Shanti Foundation (De-addiction & Rehabilitation Centre, Est. 2018). The interface is built for clinical coordinators, intake staff, and administrators who manage sensitive resident records, inquiries, and rehabilitation workflows.

The visual language combines **Corporate / Modern** structure with **Minimalism**:
- **Clinical-Grade Clarity:** Generous whitespace, crisp 1px structural borders, and high-contrast typography ensure zero ambiguity when scanning tables, intake statuses, or timestamps.
- **Calm & Dignified:** A restrained palette anchored by Deep Sage/Teal and Warm Off-White reduces visual fatigue during long administrative sessions while projecting institutional stability and care.
- **Purposeful Hierarchy:** Information is organized into clean, scannable panels without decorative clutter, keeping the focus on resident care and operational accuracy.

## Colors

The palette is strictly light-mode, pairing a Deep Sage/Teal primary accent with warm, low-glare neutrals and high-contrast slate typography.

### Core Surfaces & Text
- **App Canvas:** Warm Off-White (`#F8FAF9`) serves as the base background, softening the starkness of pure white.
- **Panels & Cards:** Crisp White (`#FFFFFF`) with subtle `1px` borders (`#D8E3E1`) to define containers cleanly.
- **Primary Text:** Dark Slate (`#1A2423`) for headings, table values, and primary labels, ensuring WCAG AA/AAA contrast.
- **Secondary Text:** Muted Slate (`#4A5D5B`) for metadata, table headers, helper text, and timestamps.
- **Primary Action:** Deep Sage/Teal (`#1E5F5B`) for primary buttons, active navigation states, and focus rings.

### Semantic Status Badges
Status badges use soft, low-saturation backgrounds paired with high-contrast text:
- **NEW:** Soft teal/blue pill (`#E0F2FE` background / `#0369A1` text)
- **CONTACTED / IN_PROGRESS:** Soft indigo/slate pill (`#E0E7FF` background / `#3730A3` text)
- **FOLLOW_UP_REQUIRED:** Soft warm amber pill (`#FEF3C7` background / `#92400E` text)
- **RESOLVED / PUBLISHED:** Soft emerald/green pill (`#D1FAE5` background / `#065F46` text)
- **CLOSED / DRAFT / UNPUBLISHED:** Neutral muted grey pill (`#F1F5F9` background / `#475569` text)

## Typography

The type system pairs **Plus Jakarta Sans** for headings with **Inter** for body copy, data tables, and UI labels.

- **Headings (`Plus Jakarta Sans`):** Provides a calm, approachable, and structured presence for page titles, section headers, and card titles.
- **Body & Tables (`Inter`):** Delivers exceptional legibility at small sizes (`12px–14px`), making dense administrative tables, intake notes, and form labels effortless to scan.
- **Tabular Numerals:** All numeric counts, metric KPIs, IDs, and timestamps must apply `font-variant-numeric: tabular-nums` so columns align vertically and numbers do not jitter when updated.

## Layout & Spacing

The portal uses a **12-column fluid grid** designed to maximize data visibility across desktop monitors while adapting cleanly to smaller viewports.

- **Desktop (`>= 1024px`):** Persistent left navigation sidebar (`240px–260px` fixed width) paired with a fluid main content area. Outer canvas margins are `1.5rem` (`24px`) with `1rem` (`16px`) column gutters.
- **Tablet (`768px – 1023px`):** Collapsible navigation drawer. Multi-column metric rows reflow from 4 columns to 2 columns.
- **Mobile (`< 768px`):** Single-column stacked layout with `1rem` (`16px`) outer margins. Data tables scroll horizontally within their crisp white panel containers or condense into stacked summary cards.

## Elevation & Depth

Hierarchy is communicated through **low-contrast outlines** and subtle surface contrast rather than heavy drop shadows.

- **Base & Panels:** Crisp White (`#FFFFFF`) panels sit directly on the Warm Off-White (`#F8FAF9`) canvas, separated by a `1px solid #D8E3E1` border.
- **Interactive Hover:** Table rows and list items use a subtle `#F8FAF9` background tint on hover rather than elevation shifts.
- **Floating Elements:** Dropdowns, date pickers, and modal dialogs use a `1px solid #D8E3E1` border combined with a soft, diffused ambient shadow (`0 4px 16px rgba(26, 36, 35, 0.08)`) to separate them from the underlying workspace.

## Shapes

The design system uses a **Soft** (`1`) roundedness scale to balance clinical precision with human warmth.

- **Inputs, Buttons & Small Controls:** `0.25rem` (`4px`) to `0.375rem` (`6px`) border radius for a crisp, structured feel.
- **Cards, Panels & Modals:** `0.5rem` (`8px`, `rounded-lg`) border radius.
- **Status Badges & Pills:** Full pill radius (`9999px`) to clearly distinguish semantic status indicators from interactive buttons.

## Components

### Buttons
- **Primary:** Deep Sage/Teal (`#1E5F5B`) background, Crisp White (`#FFFFFF`) text, `0.375rem` radius, `label-lg` typography. Hover state darkens slightly (`#174B48`).
- **Secondary / Outline:** Crisp White (`#FFFFFF`) background, `1px solid #D8E3E1` border, Dark Slate (`#1A2423`) text.
- **Ghost / Subtle:** Transparent background, Muted Slate (`#4A5D5B`) text, `#F8FAF9` background on hover.

### Chips & Status Badges
- Rendered as compact pills (`9999px` radius) using `label-sm` typography with `0.25rem 0.625rem` padding.
- Strictly use the 5 semantic color pairings (`NEW`, `CONTACTED / IN_PROGRESS`, `FOLLOW_UP_REQUIRED`, `RESOLVED / PUBLISHED`, `CLOSED / DRAFT / UNPUBLISHED`).

### Data Tables & Lists
- Housed inside Crisp White (`#FFFFFF`) panels with `1px solid #D8E3E1` borders.
- Table headers use `label-md` in Muted Slate (`#4A5D5B`) on a `#F8FAF9` header row.
- Table cells use `body-md` in Dark Slate (`#1A2423`), with `tabular-nums` enforced on all counts, IDs, and timestamps.

### Input Fields
- Crisp White (`#FFFFFF`) background, `1px solid #D8E3E1` border, `0.375rem` radius, and `body-md` text.
- Focus state applies a `1px solid #1E5F5B` border with a subtle `2px` outer ring (`rgba(30, 95, 91, 0.15)`).

### Checkboxes & Radio Buttons
- `1px solid #D8E3E1` border in default state; Deep Sage/Teal (`#1E5F5B`) fill with Crisp White checkmark/dot when selected.

### Cards
- Crisp White (`#FFFFFF`) background, `1px solid #D8E3E1` border, `0.5rem` (`rounded-lg`) radius, and `1.5rem` (`space-lg`) internal padding.
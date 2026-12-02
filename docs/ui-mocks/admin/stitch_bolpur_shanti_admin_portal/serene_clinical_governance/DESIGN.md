---
name: Serene Clinical Governance
colors:
  surface: '#f1fcf9'
  surface-dim: '#d1dcda'
  surface-bright: '#f1fcf9'
  surface-container-lowest: '#ffffff'
  surface-container-low: '#ebf6f4'
  surface-container: '#e5f0ee'
  surface-container-high: '#dfeae8'
  surface-container-highest: '#dae5e3'
  on-surface: '#131d1c'
  on-surface-variant: '#3f4947'
  inverse-surface: '#283231'
  inverse-on-surface: '#e8f3f1'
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
  tertiary: '#004834'
  on-tertiary: '#ffffff'
  tertiary-container: '#0d6249'
  on-tertiary-container: '#90dbbb'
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
  tertiary-fixed: '#a6f2d1'
  tertiary-fixed-dim: '#8bd6b6'
  on-tertiary-fixed: '#002116'
  on-tertiary-fixed-variant: '#00513b'
  background: '#f1fcf9'
  on-background: '#131d1c'
  surface-variant: '#dae5e3'
typography:
  headline-xl:
    fontFamily: Plus Jakarta Sans
    fontSize: 32px
    fontWeight: '700'
    lineHeight: 40px
    letterSpacing: -0.02em
  headline-xl-mobile:
    fontFamily: Plus Jakarta Sans
    fontSize: 26px
    fontWeight: '700'
    lineHeight: 34px
    letterSpacing: -0.01em
  headline-lg:
    fontFamily: Plus Jakarta Sans
    fontSize: 24px
    fontWeight: '600'
    lineHeight: 32px
    letterSpacing: -0.015em
  headline-md:
    fontFamily: Plus Jakarta Sans
    fontSize: 20px
    fontWeight: '600'
    lineHeight: 28px
    letterSpacing: -0.01em
  headline-sm:
    fontFamily: Plus Jakarta Sans
    fontSize: 16px
    fontWeight: '600'
    lineHeight: 24px
    letterSpacing: -0.005em
  body-lg:
    fontFamily: Inter
    fontSize: 16px
    fontWeight: '400'
    lineHeight: 24px
    letterSpacing: 0em
  body-md:
    fontFamily: Inter
    fontSize: 14px
    fontWeight: '400'
    lineHeight: 20px
    letterSpacing: 0em
  body-sm:
    fontFamily: Inter
    fontSize: 13px
    fontWeight: '400'
    lineHeight: 18px
    letterSpacing: 0.005em
  table-data:
    fontFamily: Inter
    fontSize: 13px
    fontWeight: '400'
    lineHeight: 18px
    letterSpacing: 0.01em
  label-md:
    fontFamily: Inter
    fontSize: 12px
    fontWeight: '600'
    lineHeight: 16px
    letterSpacing: 0.04em
  label-sm:
    fontFamily: Inter
    fontSize: 11px
    fontWeight: '600'
    lineHeight: 14px
    letterSpacing: 0.05em
rounded:
  sm: 0.125rem
  DEFAULT: 0.25rem
  md: 0.375rem
  lg: 0.5rem
  xl: 0.75rem
  full: 9999px
spacing:
  gutter: 1.5rem
  gutter-mobile: 0.75rem
  margin: 2rem
  margin-mobile: 1rem
  space-xs: 0.25rem
  space-sm: 0.5rem
  space-md: 1rem
  space-lg: 1.5rem
  space-xl: 2.5rem
---

## Brand & Style

This design system governs the administrative, clinical intake, and operational management ecosystem for an inpatient de-addiction and rehabilitation foundation. The interface prioritizes institutional credibility, dignified patient confidentiality, clinical clarity, and emotional composure.

The aesthetic fuses **Corporate/Modern** precision with **Tactile Clinical Minimalism**:
- **Dignified & Reassuring:** Interfaces discard high-stimulation visual noise or hyper-playful flourishes in favor of balanced typography, subdued clinical teals, and purposeful negative space that lessens administrative fatigue.
- **Structural Integrity:** Crisp 1px borders define panels and modules, preventing ambiguity in multi-tiered health records, case evaluations, and confidential patient files.
- **Quiet Authority:** Data dense without feeling congested. Form design and medical audit trails follow strict, orderly horizontal baselines that evoke clinical precision and institutional reliability.

## Colors

The palette establishes an atmosphere of clinical balance and patient privacy. The application runs natively in an intentional, high-clarity **light mode**.

### Core Palette
- **Primary (`#1E5F5B` - Deep Sage Teal):** Anchors main actions, primary navigation selections, active tabs, and key branding moments. Communicates healing, stability, and institutional authority.
- **Secondary (`#4A5D5B` - Muted Slate):** Utilized for metadata labels, contextual hints, secondary actions, and unselected navigation tiers.
- **Tertiary (`#065F46` - Clinical Emerald):** Used for confirmed clinical approvals, verified milestones, and discharge resolutions.
- **Neutral Primary (`#1A2423` - Dark Slate):** High-legibility text tone replacing harsh pure black; carries a subtle cool-slate undertone for reduced eye strain across extensive audit logs.
- **Canvas & Surface:**
  - App Canvas Background: `#F8FAF9` (Warm Off-White) provides subtle soft warmth behind structured white modules.
  - Surface & Panels: `#FFFFFF` (Crisp Pure White) delivers pristine foreground clarity for case sheets, data tables, and input cards.
  - Structural Borders: `#D8E3E1` (Refined Slate-Teal tint) provides structural containment with zero harshness.

### Semantic Status Colors
Status badges and indicators must maintain low-saturation backgrounds paired with deep, high-contrast foreground text to preserve WCAG AAA legibility in clinical registries:
- **NEW / ADMISSION INTAKE:** Soft Blue/Teal (`#E0F2FE` background / `#0369A1` text / `#BAE6FD` border).
- **CONTACTED / IN_PROGRESS:** Soft Indigo/Slate (`#EEF2FF` background / `#4338CA` text / `#E0E7FF` border).
- **FOLLOW_UP_REQUIRED / CLINICAL ALERT:** Soft Warm Amber (`#FEF3C7` background / `#92400E` text / `#FDE68A` border).
- **RESOLVED / DISCHARGED / PUBLISHED:** Soft Emerald (`#D1FAE5` background / `#065F46` text / `#A7F3D0` border).
- **CLOSED / ARCHIVED / DRAFT:** Neutral Slate Grey (`#F1F5F9` background / `#475569` text / `#E2E8F0` border).

## Typography

The typographic hierarchy balances human warmth with data-intensive utility:
- **Headings (Plus Jakarta Sans):** Introduces friendly, contemporary confidence at large scales without compromising governance seriousness. Used exclusively for dashboard metrics, page headers, modal titles, and section dividers.
- **Body, Inputs & Data (Inter):** Serves all administrative workflows. Delivers neutral clarity at small scales. 
- **Tabular Figures & Alignment:** For all patient IDs, date-time tracking, medication dosages, bed allocations, and phone numbers, activate OpenType tabular numbers (`font-feature-settings: "tnum" 1, "cv05" 1`) to ensure strict vertical column alignment across dense medical registry tables.
- **Labeling:** Form labels and column headers use uppercase or semibold tracking (`label-sm`, `label-md`) to ensure instantaneous recognition during high-velocity data entry.

## Layout & Spacing

The portal is structured around a fluid-responsive admin workbench framework governed by an 8pt architectural rhythm:
- **Workbench Architecture:** Features an anchored 260px administrative sidebar on desktop alongside a sticky top header (height 64px) for critical search, session validation, and patient emergency intake triggers.
- **Main Canvas:** Uses fluid max-width constraints (1440px max) centered on ultra-wide monitors to prevent excessive line length in long clinical narratives.
- **Grid Structure:** 
  - **Desktop (1024px+):** 12-column fluid grid, `margin`: 2rem (32px), `gutter`: 1.5rem (24px).
  - **Tablet (768px - 1023px):** 8-column layout, `margin`: 1.5rem (24px), `gutter`: 1rem (16px).
  - **Mobile (<768px):** 4-column layout, `margin-mobile`: 1rem (16px), `gutter-mobile`: 0.75rem (12px). Side navigation shifts into an off-canvas drawer with full touch containment.
- **Data Spacing Harmony:** Table rows strictly observe a 44px compact or 56px standard height rhythm, balancing scanning efficiency with touch/click safety.

## Elevation & Depth

Visual hierarchy relies on **crisp structural containment and shallow, whisper-soft tonal elevation**, steering entirely clear of exaggerated dropshadows:

1. **Base Flat Canvas (`#F8FAF9`):** Ground level. Holds structural backdrops, utility rails, and outer view containers.
2. **Elevated Panels & Cards (`#FFFFFF`):** Sits at 1px border level (`border: 1px solid #D8E3E1`). No shadow in passive state. Border handles visual demarcation.
3. **Interactive & Hover Elevation:**
   - Active interactive surfaces cast a minimal, diffuse clinical shadow: `box-shadow: 0 1px 3px 0 rgba(26, 36, 35, 0.04), 0 1px 2px -1px rgba(26, 36, 35, 0.04)`.
   - Hovered cards/modals: `box-shadow: 0 4px 12px -2px rgba(30, 95, 91, 0.06), 0 2px 6px -1px rgba(26, 36, 35, 0.03)`.
4. **Floating Overlays & Drawers:**
   - Slide-over intake logs and modals use an elevated shadow: `box-shadow: 0 20px 25px -5px rgba(26, 36, 35, 0.08), 0 8px 10px -6px rgba(26, 36, 35, 0.04)` combined with an ambient scrim overlay (`rgba(26, 36, 35, 0.4)` with 2px backdrop blur).

## Shapes

The geometric personality is **Soft (`roundedness: 1`)**, balancing clinical rigor with human accessibility:
- **Base Components (Inputs, Buttons, Cells):** `0.25rem` (4px) or `0.375rem` (6px). Keeps edges clean, tidy, and mathematically orderly for tabular layouts.
- **Cards, Modals & Detail Surfaces (`rounded-lg`):** `0.5rem` (8px). Softens the clinical environment, avoiding aggressive sharp institutional corners.
- **Flyouts & Large Containment (`rounded-xl`):** `0.75rem` (12px).
- **Status Pills & Micro Badges:** Fully circular/pill geometry (`rounded-full` / `9999px`) to create clear visual contrast against square inputs and rectangular structural cards.

## Components

### Buttons
- **Primary:** Background `#1E5F5B`, text `#FFFFFF`, border `transparent`. Hover: `#164845`. Active: `#103634`. Focus: 2px ring offset `#FFFFFF`, ring color `#1E5F5B`.
- **Secondary / Outline:** Background `#FFFFFF`, text `#1E5F5B`, border `1px solid #D8E3E1`. Hover: background `#F8FAF9`, border `#1E5F5B`.
- **Destructive:** Background `#FEF2F2`, text `#991B1B`, border `1px solid #FCA5A5`. Used for critical record archival, discharge cancellations, or emergency alerts.
- **Sizing:** Standard input-aligned heights: Small 32px, Medium 40px, Large 48px.

### Status Pills & Chips
- Always rendered as a pill with `font-size: 12px`, `font-weight: 600`, and horizontal padding `8px` with vertical padding `2px`.
- Must pair an explicit matching `1px` subtle border with the pastel background (e.g., `#E0F2FE` bg with `#BAE6FD` border and `#0369A1` text) to guarantee crisp edge separation against white tables.
- Filter chips: Outline style (`border: 1px solid #D8E3E1`, background `#FFFFFF`). When selected: Background `#1E5F5B`, text `#FFFFFF`.

### Form Fields & Inputs
- **Base Style:** Background `#FFFFFF`, border `1px solid #D8E3E1`, text `#1A2423`, placeholder `#4A5D5B` (50% opacity). Height 40px, border-radius 4px.
- **Focus State:** Border color `#1E5F5B`, box-shadow `0 0 0 3px rgba(30, 95, 91, 0.15)`.
- **Clinical Error State:** Border color `#DC2626`, box-shadow `0 0 0 3px rgba(220, 38, 38, 0.1)`. Accompanying error label in 12px Inter.
- **Labels:** Positioned atop inputs in `label-md` uppercase typography with a required asterisk (`*`) in `#DC2626`.

### Data Tables & Patient Registries
- **Container:** Pure `#FFFFFF` background encased in `1px solid #D8E3E1` with `border-radius: 8px`.
- **Header Cells:** Background `#F8FAF9`, text `#4A5D5B`, height 40px, font weight 600, 12px uppercase, bottom border `1px solid #D8E3E1`.
- **Data Rows:** Height 52px, bottom border `1px solid #F1F5F9`. Hover background `#F8FAF9`. All numerical indices and dates display in tabular mono-spaced figures.
- **Actions Column:** Right-aligned icon buttons (view, edit, triage menu) with `#4A5D5B` color turning `#1E5F5B` on hover.

### Patient Record Cards & Case Dossiers
- Surface `#FFFFFF`, border `1px solid #D8E3E1`, padding 24px (`space-lg`).
- Header split: Left side holds patient identity code and Plus Jakarta Sans headline; right side houses the primary status pill and admission timeline.
- Content sections are partitioned by thin horizontal dividers (`#F1F5F9`) with 16px vertical spacing.
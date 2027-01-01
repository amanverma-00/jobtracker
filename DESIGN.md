---
name: "Trackit"
description: "A minimal workspace for saved jobs and application progress."
colors:
  blue: "#224fb7"
  muted: "#586677"
  line: "#dfe5ec"
  soft: "#f5f7fb"
  tint: "#e7eefc"
  ink: "#18283d"
  paper: "#ffffff"
  graphite: "#192432"
  focus: "#3667dc"
  blue-hover: "#163e98"
  nav-active: "#e1eafd"
  nav-text: "#1a46aa"
  applied: "#4377dc"
  applied-text: "#1e4da5"
  applied-surface: "#eaf1ff"
  interviewing: "#ca8614"
  interviewing-text: "#855200"
  interviewing-surface: "#fff4d9"
  offer: "#25926a"
  offer-text: "#176246"
  offer-surface: "#e4f6ed"
  rejected: "#cc6867"
  rejected-text: "#9c3538"
  rejected-surface: "#ffeded"
  saved: "#77849b"
  saved-text: "#44536c"
  saved-surface: "#eef2f8"
  archived: "#898688"
  archived-text: "#565352"
  archived-surface: "#f1f0ef"
typography:
  headline:
    fontFamily: "Geist Variable, sans-serif"
    fontSize: "36px"
    fontWeight: 600
    lineHeight: 1.2
    letterSpacing: "-0.035em"
  section:
    fontFamily: "Geist Variable, sans-serif"
    fontSize: "21px"
    fontWeight: 600
    lineHeight: 1.2
    letterSpacing: "-0.035em"
  title:
    fontFamily: "Geist Variable, sans-serif"
    fontSize: "17px"
    fontWeight: 600
    lineHeight: 1.2
    letterSpacing: "-0.035em"
  metric:
    fontFamily: "Geist Variable, sans-serif"
    fontSize: "30px"
    fontWeight: 550
    lineHeight: 1.2
    letterSpacing: "-0.035em"
  body:
    fontFamily: "Geist Variable, sans-serif"
    fontSize: "14px"
    fontWeight: 400
    lineHeight: 1.5
  label:
    fontFamily: "Geist Variable, sans-serif"
    fontSize: "12px"
    fontWeight: 550
    lineHeight: 1.5
rounded:
  control: "7px"
  navigation: "8px"
  monogram: "10px"
  dialog: "14px"
  badge: "16px"
spacing:
  identity: "12px"
  fields: "16px"
  summary: "24px"
  drawer: "28px"
components:
  primary:
    rounded: "{rounded.control}"
    padding: "10px 17px"
    backgroundColor: "{colors.blue}"
    textColor: "{colors.paper}"
  secondary:
    rounded: "{rounded.control}"
    padding: "10px 17px"
    backgroundColor: "{colors.paper}"
  text:
    textColor: "{colors.blue}"
  icon:
    size: "36px"
    rounded: "{rounded.control}"
    textColor: "{colors.muted}"
  field:
    padding: "11px 13px"
    rounded: "{rounded.control}"
    backgroundColor: "{colors.paper}"
  navigation:
    backgroundColor: "{colors.nav-active}"
    textColor: "{colors.nav-text}"
    rounded: "{rounded.navigation}"
    padding: "12px 13px"
  badge:
    backgroundColor: "{colors.applied-surface}"
    textColor: "{colors.applied-text}"
    typography: "{typography.label}"
    padding: "5px 10px"
    rounded: "{rounded.badge}"
  job:
    padding: "15px 8px"
---

# Design System: Trackit

## Overview

**Creative North Star: "The application ledger"**

Trackit keeps a white workspace beside pale blue-grey navigation. Graphite type and fine rules let the eye follow a listing across the page. A single strip of counts leaves the most space for the jobs themselves.

The company monogram and job title stay together as a listing opens. On a phone, the same pair remains the first thing to read, with status aligned to the right.

**Key Characteristics**

- Tabular counts and dates
- Cobalt actions and clearly labeled status colors
- Flat rows with a full-height detail drawer

## Colors

### Primary

Cobalt marks primary actions, links and selected filters. Darken primary buttons on hover. Use pale blue behind the default monogram and a separate light blue fill for the current destination.

### Secondary

Keep the dot, text and surface tokens together for each status. Saved uses slate, Applied blue, Interviewing amber, Offer green, Rejected red and Archived warm grey. Reuse the dot color for history markers and distribution bars.

### Neutral

Paper carries the work area. Use graphite for body text, ink for counts and the wordmark, and muted slate for metadata. The soft blue-grey surface identifies navigation, detail fields and hovered rows.

## Typography

Geist Variable with a sans-serif fallback uses tabular numerals throughout. Page, section and detail headings share tight tracking and a 600 weight. Summary counts sit between the page and section headings in size. Use the lighter 550 weight for counts and compact labels.

Body copy uses 1.5 line spacing. Give saved descriptions more room at 1.75 and preserve their line breaks. At 760px and below, page headings shrink to 26px and counts to 24px.

## Layout

A sticky 242px sidebar sits beside a workspace with a 72px top bar. Center content within 1250px with 5% side gutters and 46px vertical padding. The four-column summary has 24px vertical padding. Keep search, sorting and status filters adjacent to the list.

At 1000px and below, navigation opens as a 254px overlay. At 760px and below, switch to two summary columns, full-width controls and a status select. Put location and date on the second line of each job. Stack the sign-in panels and hide the artwork at 345px and below.

## Elevation & Depth

Use 1px dividers and tinted surfaces without shadows. A translucent backdrop (#15233755) isolates dialogs. The drawer enters from 30px to the right over 240ms with ease-out. Reduced motion disables animations and transitions, including the loading spinner.

## Shapes

Controls have small rounded corners. Company initials sit in rounded squares, account initials in circles. Status pills use a 16px radius. Help dialogs have 14px corners while the drawer sits flush against the right edge.

## Components

- **Actions** use a minimum height of 42px. Secondary buttons have a fine outline, text actions underline on hover and icon buttons use a 36px square. Disabled buttons use 55% opacity.
- **Fields** use a white surface and a fine grey border. Search reserves 40px on the left for the icon. Errors use dark red text on pale red with 12px padding.
- **Navigation** uses a tinted row and heavier text for the active view. Selected filter tabs have a 2px cobalt underline. Inset their focus ring by 3px to keep it inside the scroll area.
- **Listings** use a 12px gap between monogram and title. Truncate long titles in the list and wrap full text in the drawer. Pair the status label with a small dot and 7px gap.
- **Details** open in a drawer up to 560px wide. Keep its header and actions visible while the body scrolls. Reduce body padding from 28px to 20px on narrow screens.

## Do's and Don'ts

### Do:

- **Do** repeat the company monogram at 40px in the list and 52px in the drawer.
- **Do** keep the 3px focus outline visible on keyboard navigation.

### Don't:

- **Don't** use a 6px status dot without its label in a badge.
- **Don't** split the four summary counts into raised cards or add decorative gradients.

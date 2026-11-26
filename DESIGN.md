---
name: Luma
description: Minimal controls for home lighting
colors:
  paper: "#101310"
  surface: "#191d18"
  ink: "#e5e8df"
  muted: "#a8b09f"
  line: "#343b30"
  soft: "#22281f"
  accent: "#b5cda1"
  selection: "#43523a"
  action-hover: "#c4d4b5"
  switch-off: "#636e58"
  control-line: "#718065"
  on-solid: "#12170f"
  error: "#ffb4a9"
  error-background: "#38231f"
typography:
  title:
    fontFamily: "-apple-system, BlinkMacSystemFont, Segoe UI, sans-serif"
    fontSize: "30px"
    fontWeight: 550
    lineHeight: 1.2
    letterSpacing: "-0.035em"
  home-title:
    fontSize: "24px"
    fontWeight: 550
    lineHeight: 1.2
  body:
    fontFamily: "-apple-system, BlinkMacSystemFont, Segoe UI, sans-serif"
    fontSize: "14px"
    fontWeight: 400
  label:
    fontSize: "12px"
    fontWeight: 400
rounded:
  control: "8px"
  dialog: "14px"
spacing:
  small: "8px"
  medium: "16px"
  large: "24px"
  section: "36px"
components:
  button-primary:
    backgroundColor: "{colors.ink}"
    textColor: "{colors.on-solid}"
    rounded: "{rounded.control}"
    padding: "10px 15px"
    height: "44px"
---

# Design System: Luma

## Overview

Luma keeps the interface as minimal as possible. Everyday light controls lead; connection setup is disclosed when needed. Use one system font, dark charcoal surfaces, muted sage state indicators, and plain labels.

## Colors

Use ink for primary text and action backgrounds, on-solid for text on those actions, muted text for supporting information, and accent for active controls. Dark mode is the default across forms, dialogs, and browser chrome. Preserve the actual RGB and temperature preview colors. Error colors are reserved for failures. Dividers separate content without enclosing every light in a card.

## Typography

Use the system sans serif throughout. Page titles become 28px on phones; Home uses a compact 24px title. Light names are 14px on desktop and 15px on phones; supporting labels are 12px. Numeric control values use tabular figures. No external font downloads. Favorites and favorite markers are removed.

## Layout

The content container is 1104px wide including 40px side padding. Light lists use two columns with a 48px gap, becoming one column at 600px. Tablet spacing changes at 800px. Phone side padding is 22px. Home uses compact light rows. Scenes and room filters stay in their own tabs. If a light list exceeds the available height, accessible page controls keep every light reachable without vertical scrolling. Desktop navigation moves to a four-item bottom bar on phones. Use Safari's default viewport fitting so the OS reserves hardware safe areas; keep inset padding as a fallback wherever the browser exposes nonzero values. The phone document never scrolls or rubber-bands. Size and position the outer app frame from the Visual Viewport API, falling back to window dimensions; update it on resize, keyboard panning, page restore, and resume without reflowing pinch zoom. Anchor the navigation to the bottom of that frame with the same height on every tab. Reserve its space in the frame, applying the bottom safe-area inset once. Only main content scrolls; Home stays clipped and paginated. Keep the header height consistent across tabs. Let iOS derive the installed app's status bar from the dark theme; do not set the deprecated translucent status-bar override.

Phone headers use a 76px bar plus the top safe inset. Bottom navigation has 4px above and 20px below its 52px controls, using a 77px bar plus the bottom safe inset. Keep these heights consistent across tabs.

## Elevation & Depth

List rows and sections stay flat. Shadows are reserved for modal dialogs and transient notifications. Native dialogs provide focus containment and a solid translucent backdrop.

## Shapes

The app icon uses an opaque full-bleed dark green square with a smooth sage bulb silhouette. Keep the mark inside the central maskable safe area and let the OS apply its corner mask. Export PNGs from the SVG at 180, 192, and 512px.

Controls use the control radius; dialogs use the dialog radius. Switch tracks, slider thumbs, and color swatches are round. Use fine dividers between light rows and major sections.

## Components

Controls have at least 44px of interaction height and visible keyboard focus. Switches expose their checked state; room filters and scenes expose their pressed state. Slider drafts survive polling, commit on release or keyboard completion, and cancel interrupted gestures. A light's name opens temperature, color and naming controls. Commands disable their affected controls while pending. Discovery and authorization appear only in Settings. Installation tutorials and compatibility explanations are omitted. Reduced motion removes control transitions and spinner rotation.

## Do's and Don'ts

- Do put light controls before scenes and setup.
- Do keep every navigation destination available on phones.
- Do preserve connection, loading, unavailable, empty, and error states.
- Don't add decorative heroes, slogans, external fonts, or gradients unrelated to a control.
- Don't hide essential controls behind unlabeled icons.

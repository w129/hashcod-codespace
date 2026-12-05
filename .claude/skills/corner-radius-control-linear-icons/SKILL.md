---
name: corner-radius-control-linear-icons
description: "Every vector and line-style icon must follow a strict, consistent corner radius scale (e.g., 2px outer radius, 1px inner radius) to define the software's visual personality and maintain optical harmony across nested shapes."
metadata:
  SKID: "2041229"
  icon: "pin"
  icon-size: "48"
  icon-color: "#9F6B53"
---

> [!TIP]
> Every corner in an icon set must adhere to a single predefined radius scale before being shown to the user. Never apply the same radius to nested inner and outer shapes, and never mix sharp and long-srounded corners arbitrarily within the same software interface.

## 1. Trigger (When activated)
- When they design or generate icons with containers, frames, cards, windows, buttons or polygonal shapes.
- When you need to align the visual personality of the icons with the style of the software (technical/precise, corporate/minimalist or friendly/modern).

## 2. Core Parameters (Balit paddle 2-24 px)
- **Standard scale (modern UI):**
  - **Outdoor radio ( `rx`/ `ry`):** `2 px` for main forms and containers.
  - **Inner radio / details:** `1 px` or `0.5 px` for nested elements or small corners.
- **Optical Concentricity Rule:** For nested forms, calculate the internal radius as:
  $$R_{\text{interno}} = \max(0,\; R_{\text{externo}} - \text{espaciado})$$
- **Software personality profiles:**
  - *Technician / Terminal / Industrial:* `0 px` a `0.5 px` (`stroke-linejoin="miter"`).
  - *Balanced / SaaS / Corporate:* `1.5 px` a `2 px` (`stroke-linejoin="round"`).
  - *Friendly / Consumer:* `2.5 px` a `3 px` (`stroke-linejoin="round"`).
- **Implementation SVG:** Use attributes `rx` and `ry`2precise arcs (`A`) in `<path>`. `<rect>`

## 3. Logic Flow (Prosecution Flow)
1. **Define personality:** Select the rounding profile according to the software (technical, balanced or friendly).
2. **Apply external radio:** Assign the base radio (e.g.`2 px`) to the external vertices of the main silhouette.
3. **Adjust internal radii:** Reduce the radius proportionally in inner corners and nested elements (e.g. `1 px` or `0 px`) to maintain concentric curves.
4. **Synchronize `stroke-linejoin`:** Configure `round` for rounded styles or `miter` for angular styles, avoiding conflicts between the geometry of the layout and the finish of the stroke.
5. **Validate on a real scale:** Check `16×16 px` and `24×24 px` that the radii are perceived sharp and do not distort the silhouette or accidentally turn it into a circle.

## 4. Constraints (Restrictions)
- **DO NOT** use arbitrary or irregular decimals (e.g. `rx="1.73"`).
- **DO NOT** apply the same radius to an outer edge and a concentric inner edge (generates an optical pinch effect on the corners).
- **DO NOT** mix icons with straight (`0 px`) and rounded corners (`2 px`) within the same set, except for justified semantic necessity.

## 5. Output Format (delivery format)
- Clean SVG code `rx`1with/or `A` consistent commands and `stroke-linejoin` aligned in style. `ry`
- Brief confirmation of the scale applied (e.g. *Outer: 2px - Inner: 1px - Join: round*).

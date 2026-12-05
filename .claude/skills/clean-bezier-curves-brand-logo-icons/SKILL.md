---
name: clean-bezier-curves-brand-logo-icons
description: "Every vector icon, brand mark, and software platform logo must be constructed with clean Bézier curves using the minimum number of anchor points placed strictly at horizontal and vertical extrema, ensuring effortless scalability from 16px favicons to high-resolution brand assets."
metadata:
  SKID: "2041228"
  icon: "mountain"
  icon-size: "48"
---

> [!TIP]
> Every curve must use the fewest possible anchor points placed at horizontal and extreme vertical (0o, 90, 180, 270o) with balanced, non-crossing handles. When designing for software brands or platform logos, prioritized distinctive silhouettes, geometric tension, and flawless monochrome legibility before any applying color.

## 1. Trigger (When activated)
- When designed, generate or cleaned linear vector icons containing curves, arcs or organic shapes are designed.
- When you need to create an isotype, brand symbol or minimalist logo for a platform, app or software product.
- When an existing SVG presents irregular curves, excess nodes, high weight or deformations when climbing it.

## 2. Core Parameters (Base parameters)
- **Node Location (Extreme):** Place anchor points only at the horizontal and vertical ends of each curve (north, south, east, west).
- **Handlers (Handles):** Keep the shooters strictly horizontal or vertical at the extreme points, with a proportional length (-55% of the radius for perfect circular arches).
- **UI mode vs. Brand/Logo Mode:**
  - *Interface icon:* Canvas `24×24 px`, uniform stroke (`1.5 px`), `2 px`3. `fill="none"`
  - *Platform / brand logo:* Canvas `48×48 px` or `64×64 px` (escalable to infinite), stroke with greater optical presence (`2.5 px`- `4 px` based 48 px) and unique silhouette recognizable in `16×16 px` (favicon).
- **Code Accuracy:** Rounded coordinates to a maximum of 1 or 2 decimal places (`C`, `S`, `A`, in `Q` the attribute `d` of `<path>`.

## 3. Logic Flow (Prosecution Flow)
1. **Define the brand silhouette:** Synthesize the concept of the software or platform in a memorable and distinctive geometric shape (avoid generic bookstore metaphors).
2. **Build with minimal nodes:** Scraw each curve by placing anchor points only at its horizontal/vertical ends and in abrupt direction changes.
3. **Balancing handlers:** Adjust the length of the shooters to achieve smooth transitions (optical continued) without visible bulging or chiebres.
4. **Try extreme scalability:** Validate that the form maintains its sharpness and character both in `16×16 px` (browser tab / app bar) and in `512×512 px` (splash screen / branding).
5. **Validate in monochrome:** Check that the icon or logo works in pure black (`#000000`) and pure white (`#FFFFFF`) without relying on degraded or effects.
6. **Optimize the `<path>`:** Remove redundant nodes, overlapping points and unnecessary segments to deliver a lightweight and easy-to-ded SVG.

## 4. Constraints (Restrictions)
- **DO NOT** place nodes in the middle of a diagonal curve if it can be solved with handlers from the ends.
- **DO NOT** cross or overlap adjacent node handlers (cause artifacts when expanding strokes or climbing).
- **DO NOT** use complex curves with dozens of straight micro-segments instead of Bézier commands (`C`, `S`, `A`.
- **DO NOT** design software logos with fine details that disappear or are tied when you reduce them to `16×16 px`.

## 5. Output Format (delivery format)
- Clean, `<path>` optimized and `viewBox` focused SVG code (`0 0 24 24` for UI or `0 0 48 48` for brand/logo).
- Short summary indicating: approximate number of key nodes, type of use (*UI Icon* or *Brand/Logo Mark*) and compatibility in favicon size (`16px`).

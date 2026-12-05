---
name: keylines-application-linear-icons
description: "Every vector and line-style icon generated for software interfaces must be constructed using standardized geometric keylines (circle, square, vertical rectangle, and horizontal rectangle) within the live area to guarantee uniform visual weight across the entire icon set."
metadata:
  SKID: "2041227"
  icon: "idea"
  icon-size: "48"
  icon-color: "#CB912F"
---

> [!TIP]
> Every icon must fit proportionally within its geometric keyline inside the safe area before being shown to the user. Never stretch square icons to the same outer bounds as circular icons, as this breaks optical weight weight across the UI.

## 1. Trigger (When activated)
- When designing, generate or audit multiple linear icons that should coexist in the same toolbar, menu or design system.
- When an icon is visually perceived larger, heavier or smaller than the rest of the set despite sharing it `viewBox`.

## 2. Core Parameters (Balit paddle 2-24 px)
- **Total canvas (Canvas):** `24×24 px` (`viewBox="0 0 24 24"`).
- **Safe area (Live Area):** `20×20 px` (standard perimeter margin of `2 px`).
- **Keyline Circle:** `20×20 px` diameter (take advantage of the full limit of the safe area to compensate for its lower mass in the corners).
- **Keyline Square:** `18×18 px` (reduced `1 px` by side from the circle to match the visual weight).
- **Keyline Vertical Rectangle:** `16×20 px` (e.g. documents, phones, doors).
- **Keyline Horizontal Rectangle:** `20×16 px` (e.g. mail, cards, screens).
- **Optical overflow area (Trim Area):** `2 px` Outdoors can only be slightly invaded by sharp vertices or diagonal ends (arrows, stars) for optical compensation.

## 3. Logic Flow (Prosecution Flow)
1. **Classify dominant silhouette:** Identify whether the base form of the icon corresponds to a circle, square, vertical rectangle, horizontal rectangle or diagonal shape.
2. **Assign keyline:** Fly the main structure of the icon exactly within the dimensions of the corresponding guide form.
3. **Focus on the canvas:** Align the geometric axis of the icon to the exact center (`x="12"`, `y="12"` on base `24×24`).
4. **Balance optical weight:** Compare the occupied area to neighboring shapes; if the icon is dense in internal strokes, avoid taking it to the maximum limit of the keyline.
5. **Validate together:** Check that the icon maintains visual coherence placed in row next to a circle `20 px` of and a square of `18 px`.

## 4. Constraints (Restrictions)
- **DO NOT** force all icons to occupy the `24×24 px` full ones on the canvas.
- **DO NOT** give a square icon the exact same dimensions (`20×20 px`) as a circular icon of the same set.
- **DO NOT** sacrifice the safe area ( `2 px` padding) except in fine tips requiring minimal optical compensation.

## 5. Output Format (delivery format)
- Clean SVG code, focused on `viewBox="0 0 24 24"` and adjusted to the corresponding keyline.
- Brief indication of the applied keyline (e.g. *Square 18-18*, *Circle 20-20*, *H-Rect 20o16* or *V-Rect 16-20.*

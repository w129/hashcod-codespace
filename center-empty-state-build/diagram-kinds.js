// Registers every extra builder kind (the 44 visual types of the diagram-design skill that are not built into diagram-builder.js).
//
// CONTRACT for each entry of a KINDS_* map (id = the skill's type id, e.g. 'gantt'):
//   { label, render(model, skinName: 'light'|'dark') -> { width, height, warnings: string[], svg, model }, sample: model, spec }
//   - model is plain JSON with `kind: id`; sample is a complete, good-looking Spanish example that passes the skill's checkers.
//   - render must emit the skill's exact markup via `lib` (tokens/skins, node box pattern, legend strip, accessible svg shell) and obey the
//     per-type reference in assets/diagram-design/references/type-<id>.md and its budgets (layout-budget.md). Never throw on partial models:
//     clamp, slice to budgets (and push a warning), skip rows that reference missing ids. Escape every user string with lib.esc.
//   - spec drives the generic editor: { fields: [{key,label,type?:'text'|'number'|'select',options?:[[value,label]],max?}],
//       lists: [{key,title,hint?,max,blank:{...defaults},cols:[{key,label,type?:'text'|'number'|'select'|'check'|'ref',options?,ref?:'<listKey>',max?,short?}]}] }
//     Keys are flat (no dots). Items of a list that other lists point at carry an `id` (the editor assigns one when adding); `ref` columns pick
//     among those items by `id`, showing `name` || `label`. Model nesting must therefore be expressed as flat lists linked by refs.
import { registerKinds } from './diagram-builder.js';
import { KINDS_GRAPHS } from './diagram-kinds-graphs.js';
import { KINDS_LANES } from './diagram-kinds-lanes.js';
import { KINDS_DATA } from './diagram-kinds-data.js';
import { KINDS_CHARTS } from './diagram-kinds-charts.js';
import { KINDS_ANALYSIS } from './diagram-kinds-analysis.js';

registerKinds({ ...KINDS_GRAPHS, ...KINDS_LANES, ...KINDS_DATA, ...KINDS_CHARTS, ...KINDS_ANALYSIS });

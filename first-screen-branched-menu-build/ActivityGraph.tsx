import React, { useEffect, useRef, useState } from 'react';

/*
 * jalco-ui ActivityGraph (by Justin Levine, ui.justinlevine.me, MIT) — ported from the original .tsx:
 * TS types dropped, Tailwind utility classes replaced with real CSS (this project has neither a
 * Tailwind nor a TypeScript build step), and radix-ui's Tooltip swapped for a native `title` (this
 * bundle carries only react/react-dom and @hugeicons, so it stays dependency-free). The layout math
 * (week columns, month-label placement, auto-fit block sizing) is kept verbatim.
 */

const GAP = 2;
const DAY_LABEL_WIDTH = 28;
const MONTH_LABEL_HEIGHT = 16;
const DAY_LABELS = ['Lu', 'Mi', 'Vi'];
const DAY_LABEL_INDICES = [1, 3, 5];

// Hashcod's own scale: black intensity instead of the original green.
const DEFAULT_COLOR_SCALE = ['ag-l0', 'ag-l1', 'ag-l2', 'ag-l3', 'ag-l4'];

function getIntensity(count, max) {
  if (count <= 0) return 0;
  if (max <= 0) return 0;
  const ratio = count / max;
  if (ratio <= 0.25) return 1;
  if (ratio <= 0.5) return 2;
  if (ratio <= 0.75) return 3;
  return 4;
}

function buildWeeks(data, weekCount) {
  const countMap = new Map();
  for (const entry of data) countMap.set(entry.date, (countMap.get(entry.date) ?? 0) + entry.count);

  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const todayDay = today.getDay();

  const endOfWeek = new Date(today);
  endOfWeek.setDate(today.getDate() + (6 - todayDay));

  const totalDays = weekCount * 7;
  const startDate = new Date(endOfWeek);
  startDate.setDate(endOfWeek.getDate() - totalDays + 1);

  const weeks = [];
  let currentWeek = [];
  for (let i = 0; i < totalDays; i++) {
    const d = new Date(startDate);
    d.setDate(startDate.getDate() + i);
    const key = d.toISOString().slice(0, 10);
    currentWeek.push({ date: d, count: countMap.get(key) ?? 0 });
    if (currentWeek.length === 7) { weeks.push(currentWeek); currentWeek = []; }
  }
  if (currentWeek.length > 0) weeks.push(currentWeek);
  return weeks;
}

function computeBlockSize(containerWidth, weekCount) {
  const available = containerWidth - DAY_LABEL_WIDTH;
  const size = (available - GAP * (weekCount - 1)) / weekCount;
  return Math.max(4, Math.floor(size));
}

function getMonthLabels(weeks, blockSize) {
  const months = [];
  let lastKey = '';
  for (let w = 0; w < weeks.length; w++) {
    const firstDay = weeks[w][0];
    const key = `${firstDay.date.getFullYear()}-${firstDay.date.getMonth()}`;
    if (key !== lastKey) {
      months.push({ label: firstDay.date.toLocaleString('es', { month: 'short' }), offset: w * (blockSize + GAP) });
      lastKey = key;
    }
  }
  return months;
}

function formatDate(date) {
  return date.toLocaleDateString('es', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });
}

export function ActivityGraph({ data, colorScale = DEFAULT_COLOR_SCALE, blockSize: fixedBlockSize, blockRadius = 2, weeks: weekCount = 52, className = '', ...props }: { data: any; colorScale?: any; blockSize?: number; blockRadius?: number; weeks?: number; className?: string; [key: string]: any }) {
  const containerRef = useRef(null);
  const [autoSize, setAutoSize] = useState(null);

  useEffect(() => {
    if (fixedBlockSize != null) return;
    const el = containerRef.current;
    if (!el) return;
    const observer = new ResizeObserver(entries => {
      const width = entries[0]?.contentRect.width;
      if (width && width > 0) setAutoSize(computeBlockSize(width, weekCount));
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [fixedBlockSize, weekCount]);

  const blockSize = fixedBlockSize ?? autoSize ?? 10;
  const weeks = buildWeeks(data, weekCount);
  const maxCount = Math.max(...data.map(d => d.count), 0);
  const monthLabels = getMonthLabels(weeks, blockSize);

  const gridWidth = weeks.length * (blockSize + GAP) - GAP;
  const gridHeight = 7 * (blockSize + GAP) - GAP;
  const totalWidth = DAY_LABEL_WIDTH + gridWidth;

  const isAutoFit = fixedBlockSize == null;
  const showGraph = fixedBlockSize != null || autoSize != null;

  return (
    <div
      ref={containerRef}
      className={`ag-root ${isAutoFit ? 'ag-root--fit' : 'ag-root--scroll'} ${className}`.trim()}
      role="img"
      aria-label="Actividad en la plataforma"
      data-slot="activity-graph"
      {...props}
    >
      {showGraph && (
        <div className="ag-stack" style={{ minWidth: isAutoFit ? undefined : totalWidth }}>
          <div className="ag-canvas" style={{ width: isAutoFit ? '100%' : totalWidth, height: MONTH_LABEL_HEIGHT + gridHeight }}>
            {monthLabels.map((m, i) => (
              <span key={`${m.label}-${i}`} className="ag-month-label" style={{ left: DAY_LABEL_WIDTH + m.offset, top: 0 }}>{m.label}</span>
            ))}
            {DAY_LABELS.map((label, i) => (
              <span
                key={label}
                className="ag-day-label"
                style={{ left: 0, top: MONTH_LABEL_HEIGHT + DAY_LABEL_INDICES[i] * (blockSize + GAP) + blockSize / 2 - 4 }}
              >
                {label}
              </span>
            ))}
            <div className="ag-weeks" style={{ left: DAY_LABEL_WIDTH, top: MONTH_LABEL_HEIGHT, gap: GAP }}>
              {weeks.map((week, wi) => (
                <div key={wi} className="ag-week" style={{ gap: GAP }}>
                  {week.map((day, di) => {
                    const intensity = getIntensity(day.count, maxCount);
                    const title = `${day.count} ${day.count === 1 ? 'visita' : 'visitas'} · ${formatDate(day.date)}`;
                    return (
                      <div
                        key={di}
                        className={`ag-cell ${colorScale[intensity]}`}
                        style={{ width: blockSize, height: blockSize, borderRadius: blockRadius }}
                        title={title}
                        aria-label={title}
                      />
                    );
                  })}
                </div>
              ))}
            </div>
          </div>
          <div className="ag-legend">
            <span>Menos</span>
            {colorScale.map((cls, i) => (
              <div key={i} className={`ag-legend-swatch ${cls}`} style={{ width: blockSize, height: blockSize, borderRadius: blockRadius }} />
            ))}
            <span>Más</span>
          </div>
        </div>
      )}
    </div>
  );
}

export default ActivityGraph;

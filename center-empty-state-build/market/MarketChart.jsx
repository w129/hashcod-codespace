import React, { useEffect, useRef, useState } from 'react';
import { createChart, CandlestickSeries, HistogramSeries, LineSeries } from 'lightweight-charts';
import { init as klineInit, dispose as klineDispose } from 'klinecharts';
import { init as echartsInit, use as echartsUse } from 'echarts/core';
import { LineChart } from 'echarts/charts';
import { GridComponent, TooltipComponent, DataZoomComponent } from 'echarts/components';
import { CanvasRenderer } from 'echarts/renderers';
import { heikinAshi, sma } from './series.mjs';

echartsUse([LineChart, GridComponent, TooltipComponent, DataZoomComponent, CanvasRenderer]);
const UP = '#087e65';
const DOWN = '#c24451';
const BLUE = '#2d62ba';
const GRID = '#e9eef5';

function candlesChart(host, candles, digits, indicators, timeVisible) {
  const chart = createChart(host, {
    autoSize: true,
    layout: { textColor: '#334155', attributionLogo: true },
    rightPriceScale: { borderColor: GRID },
    grid: { horzLines: { color: GRID }, vertLines: { color: GRID } },
    timeScale: { borderColor: GRID, timeVisible, secondsVisible: false },
  });
  const series = chart.addSeries(CandlestickSeries, {
    upColor: UP, downColor: DOWN, wickUpColor: UP, wickDownColor: DOWN,
    borderVisible: false, priceFormat: { type: 'price', precision: digits, minMove: 10 ** -digits },
  });
  series.setData(candles);
  if (candles.some(row => row.volume !== undefined && row.volume !== null)) {
    const volume = chart.addSeries(HistogramSeries, { priceScaleId: '', priceFormat: { type: 'volume' }, lastValueVisible: false, priceLineVisible: false });
    volume.priceScale().applyOptions({ scaleMargins: { top: 0.84, bottom: 0 } });
    volume.setData(candles.map(row => row.volume == null ? { time: row.time } : {
      time: row.time, value: row.volume, color: row.close >= row.open ? '#087e6550' : '#c2445150',
    }));
  }
  if (indicators) {
    const average = chart.addSeries(LineSeries, { color: BLUE, lineWidth: 2, lastValueVisible: false, priceLineVisible: false });
    average.setData(sma(candles, 20));
  }
  chart.timeScale().fitContent();
  return () => chart.remove();
}

function heikinChart(host, candles, digits) {
  const chart = klineInit(host);
  if (!chart) throw new Error('KLineChart unavailable');
  chart.setTimezone('Etc/UTC');
  chart.setPriceVolumePrecision(digits, 2);
  chart.applyNewData(heikinAshi(candles).map(({ time, ...row }) => ({ timestamp: time * 1000, ...row })), false);
  const resize = new ResizeObserver(() => chart.resize());
  resize.observe(host);
  return () => { resize.disconnect(); klineDispose(host); };
}

function lineChart(host, candles, digits, indicators) {
  const chart = echartsInit(host, null, { renderer: 'canvas' });
  const line = (name, data, color, areaStyle) => ({ name, type: 'line', data, showSymbol: false, lineStyle: { color, width: 2 }, areaStyle });
  const series = [line('Cierre', candles.map(row => [row.time * 1000, row.close]), UP, { color: '#087e6517' })];
  if (indicators) series.push(line('SMA 20', sma(candles, 20).map(row => [row.time * 1000, row.value]), BLUE));
  chart.setOption({
    animation: false,
    grid: { left: 16, right: 16, top: 15, bottom: 46, outerBoundsMode: 'same' },
    tooltip: { trigger: 'axis', renderMode: 'richText', axisPointer: { type: 'cross' }, valueFormatter: v => Number(v).toFixed(digits) },
    xAxis: { type: 'time', axisLabel: { hideOverlap: true } },
    yAxis: { type: 'value', position: 'right', scale: true, splitLine: { lineStyle: { color: GRID } }, axisLabel: { formatter: v => Number(v).toFixed(digits) } },
    dataZoom: [{ type: 'inside' }, { type: 'slider', height: 16, bottom: 8, showDetail: false }],
    series,
  });
  const resize = new ResizeObserver(() => chart.resize());
  resize.observe(host);
  return () => { resize.disconnect(); chart.dispose(); };
}

export default function MarketChart({ candles, mode, digits, indicators, interval, symbol }) {
  const host = useRef(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!host.current || !candles.length) return;
    setFailed(false);
    try {
      if (mode === 'line') return lineChart(host.current, candles, digits, indicators);
      if (mode === 'heikin') return heikinChart(host.current, candles, digits);
      return candlesChart(host.current, candles, digits, indicators, interval.endsWith('h'));
    } catch (error) {
      console.error('Market chart could not render', error);
      setFailed(true);
    }
  }, [candles, mode, digits, indicators, interval]);
  return <>
    <div className="hmarket-canvas" ref={host} role="img" aria-label={`Gráfico de ${symbol}, intervalo ${interval}`} />
    {failed && <p role="alert" className="hmarket-state">No se pudo dibujar el gráfico. Selecciona otro tipo de gráfico para reintentar.</p>}
  </>;
}

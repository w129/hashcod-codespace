// RCC Pendiente Normalizada para NinjaTrader 8.
// Categoria: Tendencia | Generado y validado con esquema tipado Serde (serde-rs/serde).
// Copia este archivo en Documentos\NinjaTrader 8\bin\Custom\Indicators\ y compila con F5.
// Solo analisis y dibujo sobre el grafico. No envia ordenes.
#region Using declarations
using System;
using System.Collections.Generic;
using System.ComponentModel;
using System.ComponentModel.DataAnnotations;
using System.Globalization;
using System.Windows.Media;
using System.Xml.Serialization;
using NinjaTrader.Data;
using NinjaTrader.Gui;
using NinjaTrader.Gui.Chart;
using NinjaTrader.Gui.Tools;
using NinjaTrader.NinjaScript;
using NinjaTrader.NinjaScript.DrawingTools;
#endregion

namespace NinjaTrader.NinjaScript.Indicators
{
	public class RccSlopeAngle : Indicator
	{
		protected override void OnStateChange()
		{
			if (State == State.SetDefaults)
			{
				Name = "RCC Pendiente Normalizada";
				Description = "Mide la velocidad de la EMA normalizada por ATR para distinguir tendencia limpia de rango. No envia ordenes.";
				Calculate = Calculate.OnBarClose;
				IsOverlay = false;
				DisplayInDataBox = true;
				DrawOnPricePanel = true;
				PaintPriceMarkers = false;
				IsSuspendedWhileInactive = true;
				Period = 20;
				Lookback = 3;
				AddPlot(new Stroke(Brushes.RoyalBlue, 2), PlotStyle.Line, "PendienteATR");
				AddLine(Brushes.Gray, 0, "Cero");
				MostrarGuia = true;
			}
		}

		protected override void OnBarUpdate()
		{
			if (MostrarGuia)
				Draw.TextFixed(this, "RccSlopeAngleGuia", "RCC Pendiente Normalizada\nCampos: Periodo EMA/ATR=20 | Ventana pendiente=3\nEsperado: Mide la velocidad de la EMA normalizada por ATR para distinguir tendencia limpia de rango.", TextPosition.BottomLeft, Brushes.Black, new SimpleFont("Segoe UI", 11), Brushes.Black, Brushes.White, 96);
			if (CurrentBar < Period + Lookback + 2) return;
			double atr = Math.Max(TickSize, ATR(Period)[0]);
			double slope = (EMA(Period)[0] - EMA(Period)[Lookback]) / (atr * Lookback);
			Values[0][0] = slope;
			PlotBrushes[0][0] = slope >= 0 ? Brushes.ForestGreen : Brushes.Crimson;
		}

		[NinjaScriptProperty]
		[Range(5, int.MaxValue)]
		[Display(Name = "Periodo EMA/ATR", Order = 1, GroupName = "Parametros")]
		public int Period { get; set; }
		[NinjaScriptProperty]
		[Range(1, int.MaxValue)]
		[Display(Name = "Ventana pendiente", Order = 2, GroupName = "Parametros")]
		public int Lookback { get; set; }
		[NinjaScriptProperty]
		[Display(Name = "Mostrar guia en grafico", Order = 99, GroupName = "Visual")]
		public bool MostrarGuia { get; set; }
	}
}

#region NinjaScript generated code. Neither change nor remove.
namespace NinjaTrader.NinjaScript.Indicators
{
	public partial class Indicator : NinjaTrader.Gui.NinjaScript.IndicatorRenderBase
	{
		private RccSlopeAngle[] cacheRccSlopeAngle;
		public RccSlopeAngle RccSlopeAngle(int period, int lookback, bool mostrarGuia)
		{
			return RccSlopeAngle(Input, period, lookback, mostrarGuia);
		}

		public RccSlopeAngle RccSlopeAngle(ISeries<double> input, int period, int lookback, bool mostrarGuia)
		{
			if (cacheRccSlopeAngle != null)
				for (int idx = 0; idx < cacheRccSlopeAngle.Length; idx++)
					if (cacheRccSlopeAngle[idx] != null && cacheRccSlopeAngle[idx].Period == period && cacheRccSlopeAngle[idx].Lookback == lookback && cacheRccSlopeAngle[idx].MostrarGuia == mostrarGuia && cacheRccSlopeAngle[idx].EqualsInput(input))
						return cacheRccSlopeAngle[idx];
			return CacheIndicator<RccSlopeAngle>(new RccSlopeAngle() { Period = period, Lookback = lookback, MostrarGuia = mostrarGuia }, input, ref cacheRccSlopeAngle);
		}
	}
}

namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns
{
	public partial class MarketAnalyzerColumn : MarketAnalyzerColumnBase
	{
		public Indicators.RccSlopeAngle RccSlopeAngle(int period, int lookback, bool mostrarGuia)
		{
			return indicator.RccSlopeAngle(Input, period, lookback, mostrarGuia);
		}

		public Indicators.RccSlopeAngle RccSlopeAngle(ISeries<double> input, int period, int lookback, bool mostrarGuia)
		{
			return indicator.RccSlopeAngle(input, period, lookback, mostrarGuia);
		}
	}
}

namespace NinjaTrader.NinjaScript.Strategies
{
	public partial class Strategy : NinjaTrader.Gui.NinjaScript.StrategyRenderBase
	{
		public Indicators.RccSlopeAngle RccSlopeAngle(int period, int lookback, bool mostrarGuia)
		{
			return indicator.RccSlopeAngle(Input, period, lookback, mostrarGuia);
		}

		public Indicators.RccSlopeAngle RccSlopeAngle(ISeries<double> input, int period, int lookback, bool mostrarGuia)
		{
			return indicator.RccSlopeAngle(input, period, lookback, mostrarGuia);
		}
	}
}
#endregion

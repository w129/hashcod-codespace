// RCC Pendiente OLS para NinjaTrader 8.
// Categoria: Estadística | Generado y validado con esquema tipado Serde (serde-rs/serde).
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
	public class RccLinearSlope : Indicator
	{
		protected override void OnStateChange()
		{
			if (State == State.SetDefaults)
			{
				Name = "RCC Pendiente OLS";
				Description = "Pendiente de regresión lineal por mínimos cuadrados en ventana móvil de 20 barras. No envia ordenes.";
				Calculate = Calculate.OnBarClose;
				IsOverlay = false;
				DisplayInDataBox = true;
				DrawOnPricePanel = true;
				PaintPriceMarkers = false;
				IsSuspendedWhileInactive = true;
				Period = 20;
				Multiplier = 1;
				AddPlot(Brushes.RoyalBlue, "Slope");
				AddLine(Brushes.Gray, 0, "0");
				MostrarGuia = true;
			}
		}

		protected override void OnBarUpdate()
		{
			if (MostrarGuia)
				Draw.TextFixed(this, "RccLinearSlopeGuia", "RCC Pendiente OLS\nCampos: Periodo=20 | Multiplicador / Umbral=1\nEsperado: Pendiente de regresión lineal por mínimos cuadrados en ventana móvil de 20 barras.", TextPosition.BottomLeft, Brushes.Black, new SimpleFont("Segoe UI", 11), Brushes.Black, Brushes.White, 96);
			if (CurrentBar < Period) return;
			Values[0][0] = LinRegSlope(Period)[0];
		}

		[NinjaScriptProperty]
		[Range(1, int.MaxValue)]
		[Display(Name = "Periodo", Order = 1, GroupName = "Parametros")]
		public int Period { get; set; }
		[NinjaScriptProperty]
		[Range(0, double.MaxValue)]
		[Display(Name = "Multiplicador / Umbral", Order = 2, GroupName = "Parametros")]
		public double Multiplier { get; set; }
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
		private RccLinearSlope[] cacheRccLinearSlope;
		public RccLinearSlope RccLinearSlope(int period, double multiplier, bool mostrarGuia)
		{
			return RccLinearSlope(Input, period, multiplier, mostrarGuia);
		}

		public RccLinearSlope RccLinearSlope(ISeries<double> input, int period, double multiplier, bool mostrarGuia)
		{
			if (cacheRccLinearSlope != null)
				for (int idx = 0; idx < cacheRccLinearSlope.Length; idx++)
					if (cacheRccLinearSlope[idx] != null && cacheRccLinearSlope[idx].Period == period && Math.Abs(cacheRccLinearSlope[idx].Multiplier - multiplier) < 1e-9 && cacheRccLinearSlope[idx].MostrarGuia == mostrarGuia && cacheRccLinearSlope[idx].EqualsInput(input))
						return cacheRccLinearSlope[idx];
			return CacheIndicator<RccLinearSlope>(new RccLinearSlope() { Period = period, Multiplier = multiplier, MostrarGuia = mostrarGuia }, input, ref cacheRccLinearSlope);
		}
	}
}

namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns
{
	public partial class MarketAnalyzerColumn : MarketAnalyzerColumnBase
	{
		public Indicators.RccLinearSlope RccLinearSlope(int period, double multiplier, bool mostrarGuia)
		{
			return indicator.RccLinearSlope(Input, period, multiplier, mostrarGuia);
		}

		public Indicators.RccLinearSlope RccLinearSlope(ISeries<double> input, int period, double multiplier, bool mostrarGuia)
		{
			return indicator.RccLinearSlope(input, period, multiplier, mostrarGuia);
		}
	}
}

namespace NinjaTrader.NinjaScript.Strategies
{
	public partial class Strategy : NinjaTrader.Gui.NinjaScript.StrategyRenderBase
	{
		public Indicators.RccLinearSlope RccLinearSlope(int period, double multiplier, bool mostrarGuia)
		{
			return indicator.RccLinearSlope(Input, period, multiplier, mostrarGuia);
		}

		public Indicators.RccLinearSlope RccLinearSlope(ISeries<double> input, int period, double multiplier, bool mostrarGuia)
		{
			return indicator.RccLinearSlope(input, period, multiplier, mostrarGuia);
		}
	}
}
#endregion

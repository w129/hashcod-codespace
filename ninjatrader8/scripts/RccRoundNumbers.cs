// RCC Niveles Psicológicos para NinjaTrader 8.
// Categoria: Estructura | Generado y validado con esquema tipado Serde (serde-rs/serde).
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
	public class RccRoundNumbers : Indicator
	{
		protected override void OnStateChange()
		{
			if (State == State.SetDefaults)
			{
				Name = "RCC Niveles Psicológicos";
				Description = "Dibuja niveles redondos institucionales (ej. cada 25 o 50 puntos) alrededor del precio. No envia ordenes.";
				Calculate = Calculate.OnBarClose;
				IsOverlay = true;
				DisplayInDataBox = true;
				DrawOnPricePanel = true;
				PaintPriceMarkers = false;
				IsSuspendedWhileInactive = true;
				StepPoints = 25;
				AddPlot(Brushes.Gray, "RoundUp");
				AddPlot(Brushes.Gray, "RoundDown");
				MostrarGuia = true;
			}
		}

		protected override void OnBarUpdate()
		{
			if (MostrarGuia)
				Draw.TextFixed(this, "RccRoundNumbersGuia", "RCC Niveles Psicológicos\nCampos: Paso en puntos=25\nEsperado: Dibuja niveles redondos institucionales (ej. cada 25 o 50 puntos) alrededor del precio.", TextPosition.BottomLeft, Brushes.Black, new SimpleFont("Segoe UI", 11), Brushes.Black, Brushes.White, 96);
			double step = Math.Max(TickSize, StepPoints);
			double down = Math.Floor(Close[0] / step) * step;
			Values[0][0] = down + step;
			Values[1][0] = down;
		}

		[NinjaScriptProperty]
		[Range(0.01, double.MaxValue)]
		[Display(Name = "Paso en puntos", Order = 1, GroupName = "Parametros")]
		public double StepPoints { get; set; }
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
		private RccRoundNumbers[] cacheRccRoundNumbers;
		public RccRoundNumbers RccRoundNumbers(double stepPoints, bool mostrarGuia)
		{
			return RccRoundNumbers(Input, stepPoints, mostrarGuia);
		}

		public RccRoundNumbers RccRoundNumbers(ISeries<double> input, double stepPoints, bool mostrarGuia)
		{
			if (cacheRccRoundNumbers != null)
				for (int idx = 0; idx < cacheRccRoundNumbers.Length; idx++)
					if (cacheRccRoundNumbers[idx] != null && Math.Abs(cacheRccRoundNumbers[idx].StepPoints - stepPoints) < 1e-9 && cacheRccRoundNumbers[idx].MostrarGuia == mostrarGuia && cacheRccRoundNumbers[idx].EqualsInput(input))
						return cacheRccRoundNumbers[idx];
			return CacheIndicator<RccRoundNumbers>(new RccRoundNumbers() { StepPoints = stepPoints, MostrarGuia = mostrarGuia }, input, ref cacheRccRoundNumbers);
		}
	}
}

namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns
{
	public partial class MarketAnalyzerColumn : MarketAnalyzerColumnBase
	{
		public Indicators.RccRoundNumbers RccRoundNumbers(double stepPoints, bool mostrarGuia)
		{
			return indicator.RccRoundNumbers(Input, stepPoints, mostrarGuia);
		}

		public Indicators.RccRoundNumbers RccRoundNumbers(ISeries<double> input, double stepPoints, bool mostrarGuia)
		{
			return indicator.RccRoundNumbers(input, stepPoints, mostrarGuia);
		}
	}
}

namespace NinjaTrader.NinjaScript.Strategies
{
	public partial class Strategy : NinjaTrader.Gui.NinjaScript.StrategyRenderBase
	{
		public Indicators.RccRoundNumbers RccRoundNumbers(double stepPoints, bool mostrarGuia)
		{
			return indicator.RccRoundNumbers(Input, stepPoints, mostrarGuia);
		}

		public Indicators.RccRoundNumbers RccRoundNumbers(ISeries<double> input, double stepPoints, bool mostrarGuia)
		{
			return indicator.RccRoundNumbers(input, stepPoints, mostrarGuia);
		}
	}
}
#endregion

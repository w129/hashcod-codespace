// RCC Retorno Logarítmico para NinjaTrader 8.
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
	public class RccLogReturn : Indicator
	{
		protected override void OnStateChange()
		{
			if (State == State.SetDefaults)
			{
				Name = "RCC Retorno Logarítmico";
				Description = "Retorno logarítmico barra a barra expresado en puntos porcentuales (×100). No envia ordenes.";
				Calculate = Calculate.OnBarClose;
				IsOverlay = false;
				DisplayInDataBox = true;
				DrawOnPricePanel = true;
				PaintPriceMarkers = false;
				IsSuspendedWhileInactive = true;
				Period = 1;
				Multiplier = 100;
				AddPlot(new Stroke(Brushes.RoyalBlue, 2), PlotStyle.Bar, "LogRet%");
				AddLine(Brushes.Gray, 0, "0");
				MostrarGuia = true;
			}
		}

		protected override void OnBarUpdate()
		{
			if (MostrarGuia)
				Draw.TextFixed(this, "RccLogReturnGuia", "RCC Retorno Logarítmico\nCampos: Periodo=1 | Multiplicador / Umbral=100\nEsperado: Retorno logarítmico barra a barra expresado en puntos porcentuales (×100).", TextPosition.BottomLeft, Brushes.Black, new SimpleFont("Segoe UI", 11), Brushes.Black, Brushes.White, 96);
			if (CurrentBar < Period || Close[Period] <= 0 || Close[0] <= 0) return;
			double v = Math.Log(Close[0] / Close[Period]) * Multiplier;
			Values[0][0] = v;
			PlotBrushes[0][0] = v >= 0 ? Brushes.ForestGreen : Brushes.Crimson;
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
		private RccLogReturn[] cacheRccLogReturn;
		public RccLogReturn RccLogReturn(int period, double multiplier, bool mostrarGuia)
		{
			return RccLogReturn(Input, period, multiplier, mostrarGuia);
		}

		public RccLogReturn RccLogReturn(ISeries<double> input, int period, double multiplier, bool mostrarGuia)
		{
			if (cacheRccLogReturn != null)
				for (int idx = 0; idx < cacheRccLogReturn.Length; idx++)
					if (cacheRccLogReturn[idx] != null && cacheRccLogReturn[idx].Period == period && Math.Abs(cacheRccLogReturn[idx].Multiplier - multiplier) < 1e-9 && cacheRccLogReturn[idx].MostrarGuia == mostrarGuia && cacheRccLogReturn[idx].EqualsInput(input))
						return cacheRccLogReturn[idx];
			return CacheIndicator<RccLogReturn>(new RccLogReturn() { Period = period, Multiplier = multiplier, MostrarGuia = mostrarGuia }, input, ref cacheRccLogReturn);
		}
	}
}

namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns
{
	public partial class MarketAnalyzerColumn : MarketAnalyzerColumnBase
	{
		public Indicators.RccLogReturn RccLogReturn(int period, double multiplier, bool mostrarGuia)
		{
			return indicator.RccLogReturn(Input, period, multiplier, mostrarGuia);
		}

		public Indicators.RccLogReturn RccLogReturn(ISeries<double> input, int period, double multiplier, bool mostrarGuia)
		{
			return indicator.RccLogReturn(input, period, multiplier, mostrarGuia);
		}
	}
}

namespace NinjaTrader.NinjaScript.Strategies
{
	public partial class Strategy : NinjaTrader.Gui.NinjaScript.StrategyRenderBase
	{
		public Indicators.RccLogReturn RccLogReturn(int period, double multiplier, bool mostrarGuia)
		{
			return indicator.RccLogReturn(Input, period, multiplier, mostrarGuia);
		}

		public Indicators.RccLogReturn RccLogReturn(ISeries<double> input, int period, double multiplier, bool mostrarGuia)
		{
			return indicator.RccLogReturn(input, period, multiplier, mostrarGuia);
		}
	}
}
#endregion

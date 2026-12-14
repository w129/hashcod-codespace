// RCC Cuartos de Rango 25/75 para NinjaTrader 8.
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
	public class RccQuarterLevels : Indicator
	{
		private double sHigh, sLow;

		protected override void OnStateChange()
		{
			if (State == State.SetDefaults)
			{
				Name = "RCC Cuartos de Rango 25/75";
				Description = "Divide el rango del día en 25%, 50% y 75% para lectura rápida de zonas operativas. No envia ordenes.";
				Calculate = Calculate.OnBarClose;
				IsOverlay = true;
				DisplayInDataBox = true;
				DrawOnPricePanel = true;
				PaintPriceMarkers = false;
				IsSuspendedWhileInactive = true;
				AddPlot(Brushes.SteelBlue, "Q75");
				AddPlot(new Stroke(Brushes.Gold, 2), PlotStyle.Line, "Q50");
				AddPlot(Brushes.SteelBlue, "Q25");
				MostrarGuia = true;
			}
		}

		protected override void OnBarUpdate()
		{
			if (MostrarGuia)
				Draw.TextFixed(this, "RccQuarterLevelsGuia", "RCC Cuartos de Rango 25/75\nCampos: Sin parametros obligatorios (MostrarGuia=true)\nEsperado: Divide el rango del día en 25%, 50% y 75% para lectura rápida de zonas operativas.", TextPosition.BottomLeft, Brushes.Black, new SimpleFont("Segoe UI", 11), Brushes.Black, Brushes.White, 96);
			if (Bars.IsFirstBarOfSession || CurrentBar == 0) { sHigh = High[0]; sLow = Low[0]; }
			else { if (High[0] > sHigh) sHigh = High[0]; if (Low[0] < sLow) sLow = Low[0]; }
			double rng = sHigh - sLow;
			Values[0][0] = sLow + rng * 0.75;
			Values[1][0] = sLow + rng * 0.50;
			Values[2][0] = sLow + rng * 0.25;
		}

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
		private RccQuarterLevels[] cacheRccQuarterLevels;
		public RccQuarterLevels RccQuarterLevels(bool mostrarGuia)
		{
			return RccQuarterLevels(Input, mostrarGuia);
		}

		public RccQuarterLevels RccQuarterLevels(ISeries<double> input, bool mostrarGuia)
		{
			if (cacheRccQuarterLevels != null)
				for (int idx = 0; idx < cacheRccQuarterLevels.Length; idx++)
					if (cacheRccQuarterLevels[idx] != null && cacheRccQuarterLevels[idx].MostrarGuia == mostrarGuia && cacheRccQuarterLevels[idx].EqualsInput(input))
						return cacheRccQuarterLevels[idx];
			return CacheIndicator<RccQuarterLevels>(new RccQuarterLevels() { MostrarGuia = mostrarGuia }, input, ref cacheRccQuarterLevels);
		}
	}
}

namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns
{
	public partial class MarketAnalyzerColumn : MarketAnalyzerColumnBase
	{
		public Indicators.RccQuarterLevels RccQuarterLevels(bool mostrarGuia)
		{
			return indicator.RccQuarterLevels(Input, mostrarGuia);
		}

		public Indicators.RccQuarterLevels RccQuarterLevels(ISeries<double> input, bool mostrarGuia)
		{
			return indicator.RccQuarterLevels(input, mostrarGuia);
		}
	}
}

namespace NinjaTrader.NinjaScript.Strategies
{
	public partial class Strategy : NinjaTrader.Gui.NinjaScript.StrategyRenderBase
	{
		public Indicators.RccQuarterLevels RccQuarterLevels(bool mostrarGuia)
		{
			return indicator.RccQuarterLevels(Input, mostrarGuia);
		}

		public Indicators.RccQuarterLevels RccQuarterLevels(ISeries<double> input, bool mostrarGuia)
		{
			return indicator.RccQuarterLevels(input, mostrarGuia);
		}
	}
}
#endregion

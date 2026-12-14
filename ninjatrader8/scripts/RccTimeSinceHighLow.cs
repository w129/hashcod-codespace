// RCC Barras desde HOD/LOD para NinjaTrader 8.
// Categoria: Sesiones | Generado y validado con esquema tipado Serde (serde-rs/serde).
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
	public class RccTimeSinceHighLow : Indicator
	{
		private double sHigh, sLow;
		private int barHigh, barLow;

		protected override void OnStateChange()
		{
			if (State == State.SetDefaults)
			{
				Name = "RCC Barras desde HOD/LOD";
				Description = "Muestra cuántas barras pasaron desde el máximo y desde el mínimo de la sesión. No envia ordenes.";
				Calculate = Calculate.OnBarClose;
				IsOverlay = false;
				DisplayInDataBox = true;
				DrawOnPricePanel = true;
				PaintPriceMarkers = false;
				IsSuspendedWhileInactive = true;
				AddPlot(Brushes.ForestGreen, "DesdeHOD");
				AddPlot(Brushes.Crimson, "DesdeLOD");
				MostrarGuia = true;
			}
		}

		protected override void OnBarUpdate()
		{
			if (MostrarGuia)
				Draw.TextFixed(this, "RccTimeSinceHighLowGuia", "RCC Barras desde HOD/LOD\nCampos: Sin parametros obligatorios (MostrarGuia=true)\nEsperado: Muestra cuántas barras pasaron desde el máximo y desde el mínimo de la sesión.", TextPosition.BottomLeft, Brushes.Black, new SimpleFont("Segoe UI", 11), Brushes.Black, Brushes.White, 96);
			if (Bars.IsFirstBarOfSession || CurrentBar == 0) { sHigh = High[0]; sLow = Low[0]; barHigh = CurrentBar; barLow = CurrentBar; }
			else
			{
				if (High[0] >= sHigh) { sHigh = High[0]; barHigh = CurrentBar; }
				if (Low[0] <= sLow) { sLow = Low[0]; barLow = CurrentBar; }
			}
			Values[0][0] = CurrentBar - barHigh;
			Values[1][0] = CurrentBar - barLow;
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
		private RccTimeSinceHighLow[] cacheRccTimeSinceHighLow;
		public RccTimeSinceHighLow RccTimeSinceHighLow(bool mostrarGuia)
		{
			return RccTimeSinceHighLow(Input, mostrarGuia);
		}

		public RccTimeSinceHighLow RccTimeSinceHighLow(ISeries<double> input, bool mostrarGuia)
		{
			if (cacheRccTimeSinceHighLow != null)
				for (int idx = 0; idx < cacheRccTimeSinceHighLow.Length; idx++)
					if (cacheRccTimeSinceHighLow[idx] != null && cacheRccTimeSinceHighLow[idx].MostrarGuia == mostrarGuia && cacheRccTimeSinceHighLow[idx].EqualsInput(input))
						return cacheRccTimeSinceHighLow[idx];
			return CacheIndicator<RccTimeSinceHighLow>(new RccTimeSinceHighLow() { MostrarGuia = mostrarGuia }, input, ref cacheRccTimeSinceHighLow);
		}
	}
}

namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns
{
	public partial class MarketAnalyzerColumn : MarketAnalyzerColumnBase
	{
		public Indicators.RccTimeSinceHighLow RccTimeSinceHighLow(bool mostrarGuia)
		{
			return indicator.RccTimeSinceHighLow(Input, mostrarGuia);
		}

		public Indicators.RccTimeSinceHighLow RccTimeSinceHighLow(ISeries<double> input, bool mostrarGuia)
		{
			return indicator.RccTimeSinceHighLow(input, mostrarGuia);
		}
	}
}

namespace NinjaTrader.NinjaScript.Strategies
{
	public partial class Strategy : NinjaTrader.Gui.NinjaScript.StrategyRenderBase
	{
		public Indicators.RccTimeSinceHighLow RccTimeSinceHighLow(bool mostrarGuia)
		{
			return indicator.RccTimeSinceHighLow(Input, mostrarGuia);
		}

		public Indicators.RccTimeSinceHighLow RccTimeSinceHighLow(ISeries<double> input, bool mostrarGuia)
		{
			return indicator.RccTimeSinceHighLow(input, mostrarGuia);
		}
	}
}
#endregion

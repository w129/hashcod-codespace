// RCC Punto Medio Día Previo para NinjaTrader 8.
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
	public class RccPriorDayMid : Indicator
	{
		private double curH, curL, prevH, prevL;
		private bool hasPrev;

		protected override void OnStateChange()
		{
			if (State == State.SetDefaults)
			{
				Name = "RCC Punto Medio Día Previo";
				Description = "Dibuja el 50% del rango del día anterior junto con su máximo y mínimo. No envia ordenes.";
				Calculate = Calculate.OnBarClose;
				IsOverlay = true;
				DisplayInDataBox = true;
				DrawOnPricePanel = true;
				PaintPriceMarkers = false;
				IsSuspendedWhileInactive = true;
				AddPlot(Brushes.ForestGreen, "PrevHigh");
				AddPlot(new Stroke(Brushes.Gold, 2), PlotStyle.Line, "PrevMid50");
				AddPlot(Brushes.Crimson, "PrevLow");
				MostrarGuia = true;
			}
		}

		protected override void OnBarUpdate()
		{
			if (MostrarGuia)
				Draw.TextFixed(this, "RccPriorDayMidGuia", "RCC Punto Medio Día Previo\nCampos: Sin parametros obligatorios (MostrarGuia=true)\nEsperado: Dibuja el 50% del rango del día anterior junto con su máximo y mínimo.", TextPosition.BottomLeft, Brushes.Black, new SimpleFont("Segoe UI", 11), Brushes.Black, Brushes.White, 96);
			if (CurrentBar == 0) { curH = High[0]; curL = Low[0]; return; }
			if (Bars.IsFirstBarOfSession) { prevH = curH; prevL = curL; hasPrev = true; curH = High[0]; curL = Low[0]; }
			else { if (High[0] > curH) curH = High[0]; if (Low[0] < curL) curL = Low[0]; }
			if (!hasPrev) return;
			Values[0][0] = prevH;
			Values[1][0] = (prevH + prevL) * 0.5;
			Values[2][0] = prevL;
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
		private RccPriorDayMid[] cacheRccPriorDayMid;
		public RccPriorDayMid RccPriorDayMid(bool mostrarGuia)
		{
			return RccPriorDayMid(Input, mostrarGuia);
		}

		public RccPriorDayMid RccPriorDayMid(ISeries<double> input, bool mostrarGuia)
		{
			if (cacheRccPriorDayMid != null)
				for (int idx = 0; idx < cacheRccPriorDayMid.Length; idx++)
					if (cacheRccPriorDayMid[idx] != null && cacheRccPriorDayMid[idx].MostrarGuia == mostrarGuia && cacheRccPriorDayMid[idx].EqualsInput(input))
						return cacheRccPriorDayMid[idx];
			return CacheIndicator<RccPriorDayMid>(new RccPriorDayMid() { MostrarGuia = mostrarGuia }, input, ref cacheRccPriorDayMid);
		}
	}
}

namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns
{
	public partial class MarketAnalyzerColumn : MarketAnalyzerColumnBase
	{
		public Indicators.RccPriorDayMid RccPriorDayMid(bool mostrarGuia)
		{
			return indicator.RccPriorDayMid(Input, mostrarGuia);
		}

		public Indicators.RccPriorDayMid RccPriorDayMid(ISeries<double> input, bool mostrarGuia)
		{
			return indicator.RccPriorDayMid(input, mostrarGuia);
		}
	}
}

namespace NinjaTrader.NinjaScript.Strategies
{
	public partial class Strategy : NinjaTrader.Gui.NinjaScript.StrategyRenderBase
	{
		public Indicators.RccPriorDayMid RccPriorDayMid(bool mostrarGuia)
		{
			return indicator.RccPriorDayMid(Input, mostrarGuia);
		}

		public Indicators.RccPriorDayMid RccPriorDayMid(ISeries<double> input, bool mostrarGuia)
		{
			return indicator.RccPriorDayMid(input, mostrarGuia);
		}
	}
}
#endregion

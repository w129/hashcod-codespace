// RCC Cierre Regular 16:00 para NinjaTrader 8.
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
	public class RccRthCloseLine : Indicator
	{
		private double anchorPrice;
		private bool hasAnchor;

		protected override void OnStateChange()
		{
			if (State == State.SetDefaults)
			{
				Name = "RCC Cierre Regular 16:00";
				Description = "Guarda y dibuja horizontalmente el precio exacto de cierre a las 16:00. No envia ordenes.";
				Calculate = Calculate.OnBarClose;
				IsOverlay = true;
				DisplayInDataBox = true;
				DrawOnPricePanel = true;
				PaintPriceMarkers = false;
				IsSuspendedWhileInactive = true;
				AnchorHHMM = 1600;
				AddPlot(new Stroke(Brushes.Gold, 2), PlotStyle.Line, "Nivel1600");
				MostrarGuia = true;
			}
		}

		protected override void OnBarUpdate()
		{
			if (MostrarGuia)
				Draw.TextFixed(this, "RccRthCloseLineGuia", "RCC Cierre Regular 16:00\nCampos: Hora ancla HHMM=1600\nEsperado: Guarda y dibuja horizontalmente el precio exacto de cierre a las 16:00.", TextPosition.BottomLeft, Brushes.Black, new SimpleFont("Segoe UI", 11), Brushes.Black, Brushes.White, 96);
			int hhmm = Time[0].Hour * 100 + Time[0].Minute;
			if (hhmm >= AnchorHHMM && hhmm <= AnchorHHMM + 5) { anchorPrice = Close[0]; hasAnchor = true; }
			if (hasAnchor) Values[0][0] = anchorPrice;
		}

		[NinjaScriptProperty]
		[Range(0, int.MaxValue)]
		[Display(Name = "Hora ancla HHMM", Order = 1, GroupName = "Parametros")]
		public int AnchorHHMM { get; set; }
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
		private RccRthCloseLine[] cacheRccRthCloseLine;
		public RccRthCloseLine RccRthCloseLine(int anchorHHMM, bool mostrarGuia)
		{
			return RccRthCloseLine(Input, anchorHHMM, mostrarGuia);
		}

		public RccRthCloseLine RccRthCloseLine(ISeries<double> input, int anchorHHMM, bool mostrarGuia)
		{
			if (cacheRccRthCloseLine != null)
				for (int idx = 0; idx < cacheRccRthCloseLine.Length; idx++)
					if (cacheRccRthCloseLine[idx] != null && cacheRccRthCloseLine[idx].AnchorHHMM == anchorHHMM && cacheRccRthCloseLine[idx].MostrarGuia == mostrarGuia && cacheRccRthCloseLine[idx].EqualsInput(input))
						return cacheRccRthCloseLine[idx];
			return CacheIndicator<RccRthCloseLine>(new RccRthCloseLine() { AnchorHHMM = anchorHHMM, MostrarGuia = mostrarGuia }, input, ref cacheRccRthCloseLine);
		}
	}
}

namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns
{
	public partial class MarketAnalyzerColumn : MarketAnalyzerColumnBase
	{
		public Indicators.RccRthCloseLine RccRthCloseLine(int anchorHHMM, bool mostrarGuia)
		{
			return indicator.RccRthCloseLine(Input, anchorHHMM, mostrarGuia);
		}

		public Indicators.RccRthCloseLine RccRthCloseLine(ISeries<double> input, int anchorHHMM, bool mostrarGuia)
		{
			return indicator.RccRthCloseLine(input, anchorHHMM, mostrarGuia);
		}
	}
}

namespace NinjaTrader.NinjaScript.Strategies
{
	public partial class Strategy : NinjaTrader.Gui.NinjaScript.StrategyRenderBase
	{
		public Indicators.RccRthCloseLine RccRthCloseLine(int anchorHHMM, bool mostrarGuia)
		{
			return indicator.RccRthCloseLine(Input, anchorHHMM, mostrarGuia);
		}

		public Indicators.RccRthCloseLine RccRthCloseLine(ISeries<double> input, int anchorHHMM, bool mostrarGuia)
		{
			return indicator.RccRthCloseLine(input, anchorHHMM, mostrarGuia);
		}
	}
}
#endregion

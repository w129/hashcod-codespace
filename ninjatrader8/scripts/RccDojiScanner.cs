// RCC Escáner Doji para NinjaTrader 8.
// Categoria: Velas | Generado y validado con esquema tipado Serde (serde-rs/serde).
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
	public class RccDojiScanner : Indicator
	{
		protected override void OnStateChange()
		{
			if (State == State.SetDefaults)
			{
				Name = "RCC Escáner Doji";
				Description = "Detecta velas de indecisión Doji cuyo cuerpo representa menos del 10% del rango. No envia ordenes.";
				Calculate = Calculate.OnBarClose;
				IsOverlay = true;
				DisplayInDataBox = true;
				DrawOnPricePanel = true;
				PaintPriceMarkers = false;
				IsSuspendedWhileInactive = true;
				MaxBodyPct = 0.1;
				AddPlot(new Stroke(Brushes.DimGray, 3), PlotStyle.Dot, "Doji");
				MostrarGuia = true;
			}
		}

		protected override void OnBarUpdate()
		{
			if (MostrarGuia)
				Draw.TextFixed(this, "RccDojiScannerGuia", "RCC Escáner Doji\nCampos: Cuerpo maximo (0-1)=0.1\nEsperado: Detecta velas de indecisión Doji cuyo cuerpo representa menos del 10% del rango.", TextPosition.BottomLeft, Brushes.Black, new SimpleFont("Segoe UI", 11), Brushes.Black, Brushes.White, 96);
			double rng = High[0] - Low[0];
			if (rng <= TickSize) return;
			if (Math.Abs(Close[0] - Open[0]) / rng <= MaxBodyPct) Values[0][0] = High[0] + TickSize * 3;
		}

		[NinjaScriptProperty]
		[Range(0.01, double.MaxValue)]
		[Display(Name = "Cuerpo maximo (0-1)", Order = 1, GroupName = "Parametros")]
		public double MaxBodyPct { get; set; }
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
		private RccDojiScanner[] cacheRccDojiScanner;
		public RccDojiScanner RccDojiScanner(double maxBodyPct, bool mostrarGuia)
		{
			return RccDojiScanner(Input, maxBodyPct, mostrarGuia);
		}

		public RccDojiScanner RccDojiScanner(ISeries<double> input, double maxBodyPct, bool mostrarGuia)
		{
			if (cacheRccDojiScanner != null)
				for (int idx = 0; idx < cacheRccDojiScanner.Length; idx++)
					if (cacheRccDojiScanner[idx] != null && Math.Abs(cacheRccDojiScanner[idx].MaxBodyPct - maxBodyPct) < 1e-9 && cacheRccDojiScanner[idx].MostrarGuia == mostrarGuia && cacheRccDojiScanner[idx].EqualsInput(input))
						return cacheRccDojiScanner[idx];
			return CacheIndicator<RccDojiScanner>(new RccDojiScanner() { MaxBodyPct = maxBodyPct, MostrarGuia = mostrarGuia }, input, ref cacheRccDojiScanner);
		}
	}
}

namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns
{
	public partial class MarketAnalyzerColumn : MarketAnalyzerColumnBase
	{
		public Indicators.RccDojiScanner RccDojiScanner(double maxBodyPct, bool mostrarGuia)
		{
			return indicator.RccDojiScanner(Input, maxBodyPct, mostrarGuia);
		}

		public Indicators.RccDojiScanner RccDojiScanner(ISeries<double> input, double maxBodyPct, bool mostrarGuia)
		{
			return indicator.RccDojiScanner(input, maxBodyPct, mostrarGuia);
		}
	}
}

namespace NinjaTrader.NinjaScript.Strategies
{
	public partial class Strategy : NinjaTrader.Gui.NinjaScript.StrategyRenderBase
	{
		public Indicators.RccDojiScanner RccDojiScanner(double maxBodyPct, bool mostrarGuia)
		{
			return indicator.RccDojiScanner(Input, maxBodyPct, mostrarGuia);
		}

		public Indicators.RccDojiScanner RccDojiScanner(ISeries<double> input, double maxBodyPct, bool mostrarGuia)
		{
			return indicator.RccDojiScanner(input, maxBodyPct, mostrarGuia);
		}
	}
}
#endregion

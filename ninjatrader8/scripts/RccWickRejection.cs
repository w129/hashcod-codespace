// RCC Rechazo de Mechas para NinjaTrader 8.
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
	public class RccWickRejection : Indicator
	{
		protected override void OnStateChange()
		{
			if (State == State.SetDefaults)
			{
				Name = "RCC Rechazo de Mechas";
				Description = "Compara la presión de rechazo en mecha inferior vs superior durante las últimas N velas. No envia ordenes.";
				Calculate = Calculate.OnBarClose;
				IsOverlay = false;
				DisplayInDataBox = true;
				DrawOnPricePanel = true;
				PaintPriceMarkers = false;
				IsSuspendedWhileInactive = true;
				Period = 10;
				AddPlot(new Stroke(Brushes.ForestGreen, 2), PlotStyle.Bar, "WickBias%");
				AddLine(Brushes.Gray, 0, "Neutral");
				MostrarGuia = true;
			}
		}

		protected override void OnBarUpdate()
		{
			if (MostrarGuia)
				Draw.TextFixed(this, "RccWickRejectionGuia", "RCC Rechazo de Mechas\nCampos: Periodo mechas=10\nEsperado: Compara la presión de rechazo en mecha inferior vs superior durante las últimas N velas.", TextPosition.BottomLeft, Brushes.Black, new SimpleFont("Segoe UI", 11), Brushes.Black, Brushes.White, 96);
			if (CurrentBar < Period) return;
			double lowW = 0.0, upW = 0.0;
			for (int i = 0; i < Period; i++)
			{
				upW += High[i] - Math.Max(Open[i], Close[i]);
				lowW += Math.Min(Open[i], Close[i]) - Low[i];
			}
			double sum = upW + lowW;
			double bias = sum > 1e-9 ? ((lowW - upW) / sum) * 100.0 : 0.0;
			Values[0][0] = bias;
			PlotBrushes[0][0] = bias >= 0 ? Brushes.ForestGreen : Brushes.Crimson;
		}

		[NinjaScriptProperty]
		[Range(2, int.MaxValue)]
		[Display(Name = "Periodo mechas", Order = 1, GroupName = "Parametros")]
		public int Period { get; set; }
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
		private RccWickRejection[] cacheRccWickRejection;
		public RccWickRejection RccWickRejection(int period, bool mostrarGuia)
		{
			return RccWickRejection(Input, period, mostrarGuia);
		}

		public RccWickRejection RccWickRejection(ISeries<double> input, int period, bool mostrarGuia)
		{
			if (cacheRccWickRejection != null)
				for (int idx = 0; idx < cacheRccWickRejection.Length; idx++)
					if (cacheRccWickRejection[idx] != null && cacheRccWickRejection[idx].Period == period && cacheRccWickRejection[idx].MostrarGuia == mostrarGuia && cacheRccWickRejection[idx].EqualsInput(input))
						return cacheRccWickRejection[idx];
			return CacheIndicator<RccWickRejection>(new RccWickRejection() { Period = period, MostrarGuia = mostrarGuia }, input, ref cacheRccWickRejection);
		}
	}
}

namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns
{
	public partial class MarketAnalyzerColumn : MarketAnalyzerColumnBase
	{
		public Indicators.RccWickRejection RccWickRejection(int period, bool mostrarGuia)
		{
			return indicator.RccWickRejection(Input, period, mostrarGuia);
		}

		public Indicators.RccWickRejection RccWickRejection(ISeries<double> input, int period, bool mostrarGuia)
		{
			return indicator.RccWickRejection(input, period, mostrarGuia);
		}
	}
}

namespace NinjaTrader.NinjaScript.Strategies
{
	public partial class Strategy : NinjaTrader.Gui.NinjaScript.StrategyRenderBase
	{
		public Indicators.RccWickRejection RccWickRejection(int period, bool mostrarGuia)
		{
			return indicator.RccWickRejection(Input, period, mostrarGuia);
		}

		public Indicators.RccWickRejection RccWickRejection(ISeries<double> input, int period, bool mostrarGuia)
		{
			return indicator.RccWickRejection(input, period, mostrarGuia);
		}
	}
}
#endregion

// RCC Fisher Transform para NinjaTrader 8.
// Categoria: Momento | Generado y validado con esquema tipado Serde (serde-rs/serde).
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
	public class RccFisherTransform : Indicator
	{
		protected override void OnStateChange()
		{
			if (State == State.SetDefaults)
			{
				Name = "RCC Fisher Transform";
				Description = "Transformación gaussiana de Ehlers que afila los puntos de giro del precio. No envia ordenes.";
				Calculate = Calculate.OnBarClose;
				IsOverlay = false;
				DisplayInDataBox = true;
				DrawOnPricePanel = true;
				PaintPriceMarkers = false;
				IsSuspendedWhileInactive = true;
				Period = 10;
				AddPlot(Brushes.RoyalBlue, "Fisher");
				AddPlot(Brushes.DarkOrange, "Trigger");
				AddLine(Brushes.Gray, 0, "Cero");
				MostrarGuia = true;
			}
		}

		protected override void OnBarUpdate()
		{
			if (MostrarGuia)
				Draw.TextFixed(this, "RccFisherTransformGuia", "RCC Fisher Transform\nCampos: Periodo Fisher=10\nEsperado: Transformación gaussiana de Ehlers que afila los puntos de giro del precio.", TextPosition.BottomLeft, Brushes.Black, new SimpleFont("Segoe UI", 11), Brushes.Black, Brushes.White, 96);
			if (CurrentBar < Period + 2) return;
			double f = FisherTransform(Period)[0];
			Values[0][0] = f;
			Values[1][0] = FisherTransform(Period)[1];
		}

		[NinjaScriptProperty]
		[Range(2, int.MaxValue)]
		[Display(Name = "Periodo Fisher", Order = 1, GroupName = "Parametros")]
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
		private RccFisherTransform[] cacheRccFisherTransform;
		public RccFisherTransform RccFisherTransform(int period, bool mostrarGuia)
		{
			return RccFisherTransform(Input, period, mostrarGuia);
		}

		public RccFisherTransform RccFisherTransform(ISeries<double> input, int period, bool mostrarGuia)
		{
			if (cacheRccFisherTransform != null)
				for (int idx = 0; idx < cacheRccFisherTransform.Length; idx++)
					if (cacheRccFisherTransform[idx] != null && cacheRccFisherTransform[idx].Period == period && cacheRccFisherTransform[idx].MostrarGuia == mostrarGuia && cacheRccFisherTransform[idx].EqualsInput(input))
						return cacheRccFisherTransform[idx];
			return CacheIndicator<RccFisherTransform>(new RccFisherTransform() { Period = period, MostrarGuia = mostrarGuia }, input, ref cacheRccFisherTransform);
		}
	}
}

namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns
{
	public partial class MarketAnalyzerColumn : MarketAnalyzerColumnBase
	{
		public Indicators.RccFisherTransform RccFisherTransform(int period, bool mostrarGuia)
		{
			return indicator.RccFisherTransform(Input, period, mostrarGuia);
		}

		public Indicators.RccFisherTransform RccFisherTransform(ISeries<double> input, int period, bool mostrarGuia)
		{
			return indicator.RccFisherTransform(input, period, mostrarGuia);
		}
	}
}

namespace NinjaTrader.NinjaScript.Strategies
{
	public partial class Strategy : NinjaTrader.Gui.NinjaScript.StrategyRenderBase
	{
		public Indicators.RccFisherTransform RccFisherTransform(int period, bool mostrarGuia)
		{
			return indicator.RccFisherTransform(Input, period, mostrarGuia);
		}

		public Indicators.RccFisherTransform RccFisherTransform(ISeries<double> input, int period, bool mostrarGuia)
		{
			return indicator.RccFisherTransform(input, period, mostrarGuia);
		}
	}
}
#endregion

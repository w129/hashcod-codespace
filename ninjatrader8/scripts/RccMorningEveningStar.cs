// RCC Estrella Mañana/Tarde para NinjaTrader 8.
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
	public class RccMorningEveningStar : Indicator
	{
		protected override void OnStateChange()
		{
			if (State == State.SetDefaults)
			{
				Name = "RCC Estrella Mañana/Tarde";
				Description = "Detecta secuencias de 3 velas de giro clásico en extremos de movimiento. No envia ordenes.";
				Calculate = Calculate.OnBarClose;
				IsOverlay = true;
				DisplayInDataBox = true;
				DrawOnPricePanel = true;
				PaintPriceMarkers = false;
				IsSuspendedWhileInactive = true;
				MaxMidBodyPct = 0.25;
				AddPlot(new Stroke(Brushes.ForestGreen, 3), PlotStyle.TriangleUp, "MorningStar");
				AddPlot(new Stroke(Brushes.Crimson, 3), PlotStyle.TriangleDown, "EveningStar");
				MostrarGuia = true;
			}
		}

		protected override void OnBarUpdate()
		{
			if (MostrarGuia)
				Draw.TextFixed(this, "RccMorningEveningStarGuia", "RCC Estrella Mañana/Tarde\nCampos: Cuerpo vela central max=0.25\nEsperado: Detecta secuencias de 3 velas de giro clásico en extremos de movimiento.", TextPosition.BottomLeft, Brushes.Black, new SimpleFont("Segoe UI", 11), Brushes.Black, Brushes.White, 96);
			if (CurrentBar < 2) return;
			double midRng = Math.Max(TickSize, High[1] - Low[1]);
			bool smallMid = Math.Abs(Close[1] - Open[1]) / midRng <= MaxMidBodyPct;
			if (!smallMid) return;
			if (Close[2] < Open[2] && Close[0] > Open[0] && Close[0] > (Open[2] + Close[2]) * 0.5) Values[0][0] = Low[0] - TickSize * 3;
			else if (Close[2] > Open[2] && Close[0] < Open[0] && Close[0] < (Open[2] + Close[2]) * 0.5) Values[1][0] = High[0] + TickSize * 3;
		}

		[NinjaScriptProperty]
		[Range(0.05, double.MaxValue)]
		[Display(Name = "Cuerpo vela central max", Order = 1, GroupName = "Parametros")]
		public double MaxMidBodyPct { get; set; }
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
		private RccMorningEveningStar[] cacheRccMorningEveningStar;
		public RccMorningEveningStar RccMorningEveningStar(double maxMidBodyPct, bool mostrarGuia)
		{
			return RccMorningEveningStar(Input, maxMidBodyPct, mostrarGuia);
		}

		public RccMorningEveningStar RccMorningEveningStar(ISeries<double> input, double maxMidBodyPct, bool mostrarGuia)
		{
			if (cacheRccMorningEveningStar != null)
				for (int idx = 0; idx < cacheRccMorningEveningStar.Length; idx++)
					if (cacheRccMorningEveningStar[idx] != null && Math.Abs(cacheRccMorningEveningStar[idx].MaxMidBodyPct - maxMidBodyPct) < 1e-9 && cacheRccMorningEveningStar[idx].MostrarGuia == mostrarGuia && cacheRccMorningEveningStar[idx].EqualsInput(input))
						return cacheRccMorningEveningStar[idx];
			return CacheIndicator<RccMorningEveningStar>(new RccMorningEveningStar() { MaxMidBodyPct = maxMidBodyPct, MostrarGuia = mostrarGuia }, input, ref cacheRccMorningEveningStar);
		}
	}
}

namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns
{
	public partial class MarketAnalyzerColumn : MarketAnalyzerColumnBase
	{
		public Indicators.RccMorningEveningStar RccMorningEveningStar(double maxMidBodyPct, bool mostrarGuia)
		{
			return indicator.RccMorningEveningStar(Input, maxMidBodyPct, mostrarGuia);
		}

		public Indicators.RccMorningEveningStar RccMorningEveningStar(ISeries<double> input, double maxMidBodyPct, bool mostrarGuia)
		{
			return indicator.RccMorningEveningStar(input, maxMidBodyPct, mostrarGuia);
		}
	}
}

namespace NinjaTrader.NinjaScript.Strategies
{
	public partial class Strategy : NinjaTrader.Gui.NinjaScript.StrategyRenderBase
	{
		public Indicators.RccMorningEveningStar RccMorningEveningStar(double maxMidBodyPct, bool mostrarGuia)
		{
			return indicator.RccMorningEveningStar(Input, maxMidBodyPct, mostrarGuia);
		}

		public Indicators.RccMorningEveningStar RccMorningEveningStar(ISeries<double> input, double maxMidBodyPct, bool mostrarGuia)
		{
			return indicator.RccMorningEveningStar(input, maxMidBodyPct, mostrarGuia);
		}
	}
}
#endregion

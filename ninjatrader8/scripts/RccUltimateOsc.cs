// RCC Ultimate Oscillator para NinjaTrader 8.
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
	public class RccUltimateOsc : Indicator
	{
		protected override void OnStateChange()
		{
			if (State == State.SetDefaults)
			{
				Name = "RCC Ultimate Oscillator";
				Description = "Combina presión compradora en 3 horizontes (7, 14 y 28) para reducir señales falsas. No envia ordenes.";
				Calculate = Calculate.OnBarClose;
				IsOverlay = false;
				DisplayInDataBox = true;
				DrawOnPricePanel = true;
				PaintPriceMarkers = false;
				IsSuspendedWhileInactive = true;
				Fast = 7;
				Intermediate = 14;
				Slow = 28;
				AddPlot(Brushes.RoyalBlue, "UltimateOsc");
				AddLine(Brushes.Crimson, 70, "70");
				AddLine(Brushes.ForestGreen, 30, "30");
				MostrarGuia = true;
			}
		}

		protected override void OnBarUpdate()
		{
			if (MostrarGuia)
				Draw.TextFixed(this, "RccUltimateOscGuia", "RCC Ultimate Oscillator\nCampos: Rapido=7 | Medio=14 | Lento=28\nEsperado: Combina presión compradora en 3 horizontes (7, 14 y 28) para reducir señales falsas.", TextPosition.BottomLeft, Brushes.Black, new SimpleFont("Segoe UI", 11), Brushes.Black, Brushes.White, 96);
			if (CurrentBar < Slow + 2) return;
			Values[0][0] = UltimateOscillator(Fast, Intermediate, Slow)[0];
		}

		[NinjaScriptProperty]
		[Range(2, int.MaxValue)]
		[Display(Name = "Rapido", Order = 1, GroupName = "Parametros")]
		public int Fast { get; set; }
		[NinjaScriptProperty]
		[Range(4, int.MaxValue)]
		[Display(Name = "Medio", Order = 2, GroupName = "Parametros")]
		public int Intermediate { get; set; }
		[NinjaScriptProperty]
		[Range(8, int.MaxValue)]
		[Display(Name = "Lento", Order = 3, GroupName = "Parametros")]
		public int Slow { get; set; }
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
		private RccUltimateOsc[] cacheRccUltimateOsc;
		public RccUltimateOsc RccUltimateOsc(int fast, int intermediate, int slow, bool mostrarGuia)
		{
			return RccUltimateOsc(Input, fast, intermediate, slow, mostrarGuia);
		}

		public RccUltimateOsc RccUltimateOsc(ISeries<double> input, int fast, int intermediate, int slow, bool mostrarGuia)
		{
			if (cacheRccUltimateOsc != null)
				for (int idx = 0; idx < cacheRccUltimateOsc.Length; idx++)
					if (cacheRccUltimateOsc[idx] != null && cacheRccUltimateOsc[idx].Fast == fast && cacheRccUltimateOsc[idx].Intermediate == intermediate && cacheRccUltimateOsc[idx].Slow == slow && cacheRccUltimateOsc[idx].MostrarGuia == mostrarGuia && cacheRccUltimateOsc[idx].EqualsInput(input))
						return cacheRccUltimateOsc[idx];
			return CacheIndicator<RccUltimateOsc>(new RccUltimateOsc() { Fast = fast, Intermediate = intermediate, Slow = slow, MostrarGuia = mostrarGuia }, input, ref cacheRccUltimateOsc);
		}
	}
}

namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns
{
	public partial class MarketAnalyzerColumn : MarketAnalyzerColumnBase
	{
		public Indicators.RccUltimateOsc RccUltimateOsc(int fast, int intermediate, int slow, bool mostrarGuia)
		{
			return indicator.RccUltimateOsc(Input, fast, intermediate, slow, mostrarGuia);
		}

		public Indicators.RccUltimateOsc RccUltimateOsc(ISeries<double> input, int fast, int intermediate, int slow, bool mostrarGuia)
		{
			return indicator.RccUltimateOsc(input, fast, intermediate, slow, mostrarGuia);
		}
	}
}

namespace NinjaTrader.NinjaScript.Strategies
{
	public partial class Strategy : NinjaTrader.Gui.NinjaScript.StrategyRenderBase
	{
		public Indicators.RccUltimateOsc RccUltimateOsc(int fast, int intermediate, int slow, bool mostrarGuia)
		{
			return indicator.RccUltimateOsc(Input, fast, intermediate, slow, mostrarGuia);
		}

		public Indicators.RccUltimateOsc RccUltimateOsc(ISeries<double> input, int fast, int intermediate, int slow, bool mostrarGuia)
		{
			return indicator.RccUltimateOsc(input, fast, intermediate, slow, mostrarGuia);
		}
	}
}
#endregion

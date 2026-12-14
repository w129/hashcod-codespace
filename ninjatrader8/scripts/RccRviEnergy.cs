// RCC Relative Vigor Index para NinjaTrader 8.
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
	public class RccRviEnergy : Indicator
	{
		protected override void OnStateChange()
		{
			if (State == State.SetDefaults)
			{
				Name = "RCC Relative Vigor Index";
				Description = "Compara el cierre-apertura contra el rango total de la vela para medir vigor real. No envia ordenes.";
				Calculate = Calculate.OnBarClose;
				IsOverlay = false;
				DisplayInDataBox = true;
				DrawOnPricePanel = true;
				PaintPriceMarkers = false;
				IsSuspendedWhileInactive = true;
				Period = 10;
				AddPlot(Brushes.ForestGreen, "RVI");
				AddPlot(Brushes.Crimson, "Signal");
				AddLine(Brushes.Gray, 0, "Cero");
				MostrarGuia = true;
			}
		}

		protected override void OnBarUpdate()
		{
			if (MostrarGuia)
				Draw.TextFixed(this, "RccRviEnergyGuia", "RCC Relative Vigor Index\nCampos: Periodo RVI=10\nEsperado: Compara el cierre-apertura contra el rango total de la vela para medir vigor real.", TextPosition.BottomLeft, Brushes.Black, new SimpleFont("Segoe UI", 11), Brushes.Black, Brushes.White, 96);
			if (CurrentBar < Period + 4) return;
			double num = 0.0, den = 0.0;
			for (int i = 0; i < Period; i++) { num += (Close[i] - Open[i]); den += Math.Max(TickSize, High[i] - Low[i]); }
			Values[0][0] = den > 1e-9 ? num / den : 0.0;
			Values[1][0] = SMA(Values[0], 4)[0];
		}

		[NinjaScriptProperty]
		[Range(2, int.MaxValue)]
		[Display(Name = "Periodo RVI", Order = 1, GroupName = "Parametros")]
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
		private RccRviEnergy[] cacheRccRviEnergy;
		public RccRviEnergy RccRviEnergy(int period, bool mostrarGuia)
		{
			return RccRviEnergy(Input, period, mostrarGuia);
		}

		public RccRviEnergy RccRviEnergy(ISeries<double> input, int period, bool mostrarGuia)
		{
			if (cacheRccRviEnergy != null)
				for (int idx = 0; idx < cacheRccRviEnergy.Length; idx++)
					if (cacheRccRviEnergy[idx] != null && cacheRccRviEnergy[idx].Period == period && cacheRccRviEnergy[idx].MostrarGuia == mostrarGuia && cacheRccRviEnergy[idx].EqualsInput(input))
						return cacheRccRviEnergy[idx];
			return CacheIndicator<RccRviEnergy>(new RccRviEnergy() { Period = period, MostrarGuia = mostrarGuia }, input, ref cacheRccRviEnergy);
		}
	}
}

namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns
{
	public partial class MarketAnalyzerColumn : MarketAnalyzerColumnBase
	{
		public Indicators.RccRviEnergy RccRviEnergy(int period, bool mostrarGuia)
		{
			return indicator.RccRviEnergy(Input, period, mostrarGuia);
		}

		public Indicators.RccRviEnergy RccRviEnergy(ISeries<double> input, int period, bool mostrarGuia)
		{
			return indicator.RccRviEnergy(input, period, mostrarGuia);
		}
	}
}

namespace NinjaTrader.NinjaScript.Strategies
{
	public partial class Strategy : NinjaTrader.Gui.NinjaScript.StrategyRenderBase
	{
		public Indicators.RccRviEnergy RccRviEnergy(int period, bool mostrarGuia)
		{
			return indicator.RccRviEnergy(Input, period, mostrarGuia);
		}

		public Indicators.RccRviEnergy RccRviEnergy(ISeries<double> input, int period, bool mostrarGuia)
		{
			return indicator.RccRviEnergy(input, period, mostrarGuia);
		}
	}
}
#endregion

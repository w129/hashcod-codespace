// RCC Zonas Dinámicas S/R para NinjaTrader 8.
// Categoria: Multi-Mercado | Generado y validado con esquema tipado Serde (serde-rs/serde).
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
	public class RccSupportResistBands : Indicator
	{
		protected override void OnStateChange()
		{
			if (State == State.SetDefaults)
			{
				Name = "RCC Zonas Dinámicas S/R";
				Description = "Traza zonas recientes de soporte y resistencia combinando extremos de 20 y 50 barras. No envia ordenes.";
				Calculate = Calculate.OnBarClose;
				IsOverlay = true;
				DisplayInDataBox = true;
				DrawOnPricePanel = true;
				PaintPriceMarkers = false;
				IsSuspendedWhileInactive = true;
				Period = 20;
				Multiplier = 50;
				AddPlot(Brushes.Crimson, "Resistencia");
				AddPlot(Brushes.ForestGreen, "Soporte");
				MostrarGuia = true;
			}
		}

		protected override void OnBarUpdate()
		{
			if (MostrarGuia)
				Draw.TextFixed(this, "RccSupportResistBandsGuia", "RCC Zonas Dinámicas S/R\nCampos: Periodo=20 | Factor=50\nEsperado: Traza zonas recientes de soporte y resistencia combinando extremos de 20 y 50 barras.", TextPosition.BottomLeft, Brushes.Black, new SimpleFont("Segoe UI", 11), Brushes.Black, Brushes.White, 96);
			int slow = Math.Max(Period + 1, (int)Math.Round(Multiplier));
			if (CurrentBar < slow) return;
			Values[0][0] = (MAX(High, Period)[0] + MAX(High, slow)[0]) * 0.5;
			Values[1][0] = (MIN(Low, Period)[0] + MIN(Low, slow)[0]) * 0.5;
		}

		[NinjaScriptProperty]
		[Range(1, int.MaxValue)]
		[Display(Name = "Periodo", Order = 1, GroupName = "Parametros")]
		public int Period { get; set; }
		[NinjaScriptProperty]
		[Range(0.1, double.MaxValue)]
		[Display(Name = "Factor", Order = 2, GroupName = "Parametros")]
		public double Multiplier { get; set; }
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
		private RccSupportResistBands[] cacheRccSupportResistBands;
		public RccSupportResistBands RccSupportResistBands(int period, double multiplier, bool mostrarGuia)
		{
			return RccSupportResistBands(Input, period, multiplier, mostrarGuia);
		}

		public RccSupportResistBands RccSupportResistBands(ISeries<double> input, int period, double multiplier, bool mostrarGuia)
		{
			if (cacheRccSupportResistBands != null)
				for (int idx = 0; idx < cacheRccSupportResistBands.Length; idx++)
					if (cacheRccSupportResistBands[idx] != null && cacheRccSupportResistBands[idx].Period == period && Math.Abs(cacheRccSupportResistBands[idx].Multiplier - multiplier) < 1e-9 && cacheRccSupportResistBands[idx].MostrarGuia == mostrarGuia && cacheRccSupportResistBands[idx].EqualsInput(input))
						return cacheRccSupportResistBands[idx];
			return CacheIndicator<RccSupportResistBands>(new RccSupportResistBands() { Period = period, Multiplier = multiplier, MostrarGuia = mostrarGuia }, input, ref cacheRccSupportResistBands);
		}
	}
}

namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns
{
	public partial class MarketAnalyzerColumn : MarketAnalyzerColumnBase
	{
		public Indicators.RccSupportResistBands RccSupportResistBands(int period, double multiplier, bool mostrarGuia)
		{
			return indicator.RccSupportResistBands(Input, period, multiplier, mostrarGuia);
		}

		public Indicators.RccSupportResistBands RccSupportResistBands(ISeries<double> input, int period, double multiplier, bool mostrarGuia)
		{
			return indicator.RccSupportResistBands(input, period, multiplier, mostrarGuia);
		}
	}
}

namespace NinjaTrader.NinjaScript.Strategies
{
	public partial class Strategy : NinjaTrader.Gui.NinjaScript.StrategyRenderBase
	{
		public Indicators.RccSupportResistBands RccSupportResistBands(int period, double multiplier, bool mostrarGuia)
		{
			return indicator.RccSupportResistBands(Input, period, multiplier, mostrarGuia);
		}

		public Indicators.RccSupportResistBands RccSupportResistBands(ISeries<double> input, int period, double multiplier, bool mostrarGuia)
		{
			return indicator.RccSupportResistBands(input, period, multiplier, mostrarGuia);
		}
	}
}
#endregion

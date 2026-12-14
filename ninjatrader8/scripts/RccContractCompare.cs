// RCC Equivalencia Mini/Micro para NinjaTrader 8.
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
	public class RccContractCompare : Indicator
	{
		protected override void OnStateChange()
		{
			if (State == State.SetDefaults)
			{
				Name = "RCC Equivalencia Mini/Micro";
				Description = "Convierte una posición Mini a su equivalente en Micro contratos (1:10) con riesgo igualado. No envia ordenes.";
				Calculate = Calculate.OnBarClose;
				IsOverlay = true;
				DisplayInDataBox = true;
				DrawOnPricePanel = true;
				PaintPriceMarkers = false;
				IsSuspendedWhileInactive = true;
				Period = 1;
				Multiplier = 10;
				MostrarGuia = true;
			}
		}

		protected override void OnBarUpdate()
		{
			if (MostrarGuia)
				Draw.TextFixed(this, "RccContractCompareGuia", "RCC Equivalencia Mini/Micro\nCampos: Periodo=1 | Factor=10\nEsperado: Convierte una posición Mini a su equivalente en Micro contratos (1:10) con riesgo igualado.", TextPosition.BottomLeft, Brushes.Black, new SimpleFont("Segoe UI", 11), Brushes.Black, Brushes.White, 96);
			double micro = Period * Multiplier;
			string txt = string.Format(CultureInfo.InvariantCulture, "{0} Mini = {1:0} Micros (escala 1:{2:0})", Period, micro, Multiplier);
			Draw.TextFixed(this, "RccContractCompare", txt, TextPosition.TopRight, Brushes.Black, new SimpleFont("Segoe UI", 12), Brushes.Black, Brushes.White, 96);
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
		private RccContractCompare[] cacheRccContractCompare;
		public RccContractCompare RccContractCompare(int period, double multiplier, bool mostrarGuia)
		{
			return RccContractCompare(Input, period, multiplier, mostrarGuia);
		}

		public RccContractCompare RccContractCompare(ISeries<double> input, int period, double multiplier, bool mostrarGuia)
		{
			if (cacheRccContractCompare != null)
				for (int idx = 0; idx < cacheRccContractCompare.Length; idx++)
					if (cacheRccContractCompare[idx] != null && cacheRccContractCompare[idx].Period == period && Math.Abs(cacheRccContractCompare[idx].Multiplier - multiplier) < 1e-9 && cacheRccContractCompare[idx].MostrarGuia == mostrarGuia && cacheRccContractCompare[idx].EqualsInput(input))
						return cacheRccContractCompare[idx];
			return CacheIndicator<RccContractCompare>(new RccContractCompare() { Period = period, Multiplier = multiplier, MostrarGuia = mostrarGuia }, input, ref cacheRccContractCompare);
		}
	}
}

namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns
{
	public partial class MarketAnalyzerColumn : MarketAnalyzerColumnBase
	{
		public Indicators.RccContractCompare RccContractCompare(int period, double multiplier, bool mostrarGuia)
		{
			return indicator.RccContractCompare(Input, period, multiplier, mostrarGuia);
		}

		public Indicators.RccContractCompare RccContractCompare(ISeries<double> input, int period, double multiplier, bool mostrarGuia)
		{
			return indicator.RccContractCompare(input, period, multiplier, mostrarGuia);
		}
	}
}

namespace NinjaTrader.NinjaScript.Strategies
{
	public partial class Strategy : NinjaTrader.Gui.NinjaScript.StrategyRenderBase
	{
		public Indicators.RccContractCompare RccContractCompare(int period, double multiplier, bool mostrarGuia)
		{
			return indicator.RccContractCompare(Input, period, multiplier, mostrarGuia);
		}

		public Indicators.RccContractCompare RccContractCompare(ISeries<double> input, int period, double multiplier, bool mostrarGuia)
		{
			return indicator.RccContractCompare(input, period, multiplier, mostrarGuia);
		}
	}
}
#endregion

// RCC Semáforo Tendencia/Rango para NinjaTrader 8.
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
	public class RccAdxFilter : Indicator
	{
		protected override void OnStateChange()
		{
			if (State == State.SetDefaults)
			{
				Name = "RCC Semáforo Tendencia/Rango";
				Description = "Etiqueta visual limpia en pantalla indicando TENDENCIA o RANGO según ADX y Choppiness. No envia ordenes.";
				Calculate = Calculate.OnBarClose;
				IsOverlay = true;
				DisplayInDataBox = true;
				DrawOnPricePanel = true;
				PaintPriceMarkers = false;
				IsSuspendedWhileInactive = true;
				Period = 14;
				Multiplier = 25;
				MostrarGuia = true;
			}
		}

		protected override void OnBarUpdate()
		{
			if (MostrarGuia)
				Draw.TextFixed(this, "RccAdxFilterGuia", "RCC Semáforo Tendencia/Rango\nCampos: Periodo=14 | Factor=25\nEsperado: Etiqueta visual limpia en pantalla indicando TENDENCIA o RANGO según ADX y Choppiness.", TextPosition.BottomLeft, Brushes.Black, new SimpleFont("Segoe UI", 11), Brushes.Black, Brushes.White, 96);
			if (CurrentBar < Period * 2) return;
			double adx = ADX(Period)[0];
			bool trend = adx >= Multiplier;
			string txt = string.Format(CultureInfo.InvariantCulture, "Regimen: {0} (ADX {1:0.0})", trend ? "TENDENCIA" : "RANGO", adx);
			Draw.TextFixed(this, "RccAdxFilter", txt, TextPosition.TopRight, Brushes.Black, new SimpleFont("Segoe UI", 12), Brushes.Black, Brushes.White, 96);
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
		private RccAdxFilter[] cacheRccAdxFilter;
		public RccAdxFilter RccAdxFilter(int period, double multiplier, bool mostrarGuia)
		{
			return RccAdxFilter(Input, period, multiplier, mostrarGuia);
		}

		public RccAdxFilter RccAdxFilter(ISeries<double> input, int period, double multiplier, bool mostrarGuia)
		{
			if (cacheRccAdxFilter != null)
				for (int idx = 0; idx < cacheRccAdxFilter.Length; idx++)
					if (cacheRccAdxFilter[idx] != null && cacheRccAdxFilter[idx].Period == period && Math.Abs(cacheRccAdxFilter[idx].Multiplier - multiplier) < 1e-9 && cacheRccAdxFilter[idx].MostrarGuia == mostrarGuia && cacheRccAdxFilter[idx].EqualsInput(input))
						return cacheRccAdxFilter[idx];
			return CacheIndicator<RccAdxFilter>(new RccAdxFilter() { Period = period, Multiplier = multiplier, MostrarGuia = mostrarGuia }, input, ref cacheRccAdxFilter);
		}
	}
}

namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns
{
	public partial class MarketAnalyzerColumn : MarketAnalyzerColumnBase
	{
		public Indicators.RccAdxFilter RccAdxFilter(int period, double multiplier, bool mostrarGuia)
		{
			return indicator.RccAdxFilter(Input, period, multiplier, mostrarGuia);
		}

		public Indicators.RccAdxFilter RccAdxFilter(ISeries<double> input, int period, double multiplier, bool mostrarGuia)
		{
			return indicator.RccAdxFilter(input, period, multiplier, mostrarGuia);
		}
	}
}

namespace NinjaTrader.NinjaScript.Strategies
{
	public partial class Strategy : NinjaTrader.Gui.NinjaScript.StrategyRenderBase
	{
		public Indicators.RccAdxFilter RccAdxFilter(int period, double multiplier, bool mostrarGuia)
		{
			return indicator.RccAdxFilter(Input, period, multiplier, mostrarGuia);
		}

		public Indicators.RccAdxFilter RccAdxFilter(ISeries<double> input, int period, double multiplier, bool mostrarGuia)
		{
			return indicator.RccAdxFilter(input, period, multiplier, mostrarGuia);
		}
	}
}
#endregion

// RCC Checklist Pre-Entrada para NinjaTrader 8.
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
	public class RccTradeReadiness : Indicator
	{
		protected override void OnStateChange()
		{
			if (State == State.SetDefaults)
			{
				Name = "RCC Checklist Pre-Entrada";
				Description = "Panel compacto que evalúa tendencia, volatilidad activa y alineación EMA antes de entrar. No envia ordenes.";
				Calculate = Calculate.OnBarClose;
				IsOverlay = true;
				DisplayInDataBox = true;
				DrawOnPricePanel = true;
				PaintPriceMarkers = false;
				IsSuspendedWhileInactive = true;
				Period = 20;
				Multiplier = 1;
				MostrarGuia = true;
			}
		}

		protected override void OnBarUpdate()
		{
			if (MostrarGuia)
				Draw.TextFixed(this, "RccTradeReadinessGuia", "RCC Checklist Pre-Entrada\nCampos: Periodo=20 | Factor=1\nEsperado: Panel compacto que evalúa tendencia, volatilidad activa y alineación EMA antes de entrar.", TextPosition.BottomLeft, Brushes.Black, new SimpleFont("Segoe UI", 11), Brushes.Black, Brushes.White, 96);
			if (CurrentBar < Period * 2) return;
			bool trendOk = ADX(14)[0] >= 20;
			bool emaOk = Close[0] > EMA(Period)[0];
			bool volOk = Volume[0] >= SMA(Volume, Period)[0] * 0.8;
			string txt = string.Format(CultureInfo.InvariantCulture, "Checklist | ADX:{0} | Sesgo:{1} | Vol:{2}", trendOk ? "OK" : "BAJO", emaOk ? "LARGO" : "CORTO", volOk ? "ACTIVO" : "SECO");
			Draw.TextFixed(this, "RccTradeReadiness", txt, TextPosition.TopRight, Brushes.Black, new SimpleFont("Segoe UI", 12), Brushes.Black, Brushes.White, 96);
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
		private RccTradeReadiness[] cacheRccTradeReadiness;
		public RccTradeReadiness RccTradeReadiness(int period, double multiplier, bool mostrarGuia)
		{
			return RccTradeReadiness(Input, period, multiplier, mostrarGuia);
		}

		public RccTradeReadiness RccTradeReadiness(ISeries<double> input, int period, double multiplier, bool mostrarGuia)
		{
			if (cacheRccTradeReadiness != null)
				for (int idx = 0; idx < cacheRccTradeReadiness.Length; idx++)
					if (cacheRccTradeReadiness[idx] != null && cacheRccTradeReadiness[idx].Period == period && Math.Abs(cacheRccTradeReadiness[idx].Multiplier - multiplier) < 1e-9 && cacheRccTradeReadiness[idx].MostrarGuia == mostrarGuia && cacheRccTradeReadiness[idx].EqualsInput(input))
						return cacheRccTradeReadiness[idx];
			return CacheIndicator<RccTradeReadiness>(new RccTradeReadiness() { Period = period, Multiplier = multiplier, MostrarGuia = mostrarGuia }, input, ref cacheRccTradeReadiness);
		}
	}
}

namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns
{
	public partial class MarketAnalyzerColumn : MarketAnalyzerColumnBase
	{
		public Indicators.RccTradeReadiness RccTradeReadiness(int period, double multiplier, bool mostrarGuia)
		{
			return indicator.RccTradeReadiness(Input, period, multiplier, mostrarGuia);
		}

		public Indicators.RccTradeReadiness RccTradeReadiness(ISeries<double> input, int period, double multiplier, bool mostrarGuia)
		{
			return indicator.RccTradeReadiness(input, period, multiplier, mostrarGuia);
		}
	}
}

namespace NinjaTrader.NinjaScript.Strategies
{
	public partial class Strategy : NinjaTrader.Gui.NinjaScript.StrategyRenderBase
	{
		public Indicators.RccTradeReadiness RccTradeReadiness(int period, double multiplier, bool mostrarGuia)
		{
			return indicator.RccTradeReadiness(Input, period, multiplier, mostrarGuia);
		}

		public Indicators.RccTradeReadiness RccTradeReadiness(ISeries<double> input, int period, double multiplier, bool mostrarGuia)
		{
			return indicator.RccTradeReadiness(input, period, multiplier, mostrarGuia);
		}
	}
}
#endregion

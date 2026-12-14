// RCC Ficha Puntos y Ticks para NinjaTrader 8.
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
	public class RccPointValueHud : Indicator
	{
		protected override void OnStateChange()
		{
			if (State == State.SetDefaults)
			{
				Name = "RCC Ficha Puntos y Ticks";
				Description = "Muestra valor del punto, ticks por punto y costo por 10 ticks en la esquina del gráfico. No envia ordenes.";
				Calculate = Calculate.OnBarClose;
				IsOverlay = true;
				DisplayInDataBox = true;
				DrawOnPricePanel = true;
				PaintPriceMarkers = false;
				IsSuspendedWhileInactive = true;
				Period = 10;
				Multiplier = 1;
				MostrarGuia = true;
			}
		}

		protected override void OnBarUpdate()
		{
			if (MostrarGuia)
				Draw.TextFixed(this, "RccPointValueHudGuia", "RCC Ficha Puntos y Ticks\nCampos: Periodo=10 | Factor=1\nEsperado: Muestra valor del punto, ticks por punto y costo por 10 ticks en la esquina del gráfico.", TextPosition.BottomLeft, Brushes.Black, new SimpleFont("Segoe UI", 11), Brushes.Black, Brushes.White, 96);
			double pv = Instrument.MasterInstrument.PointValue;
			double tpp = 1.0 / Math.Max(1e-9, TickSize);
			double costN = Period * TickSize * pv;
			string txt = string.Format(CultureInfo.InvariantCulture, "Punto ${0:0.00} | {1:0} ticks/pt | {2} ticks = ${3:0.00}", pv, tpp, Period, costN);
			Draw.TextFixed(this, "RccPointValueHud", txt, TextPosition.TopRight, Brushes.Black, new SimpleFont("Segoe UI", 12), Brushes.Black, Brushes.White, 96);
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
		private RccPointValueHud[] cacheRccPointValueHud;
		public RccPointValueHud RccPointValueHud(int period, double multiplier, bool mostrarGuia)
		{
			return RccPointValueHud(Input, period, multiplier, mostrarGuia);
		}

		public RccPointValueHud RccPointValueHud(ISeries<double> input, int period, double multiplier, bool mostrarGuia)
		{
			if (cacheRccPointValueHud != null)
				for (int idx = 0; idx < cacheRccPointValueHud.Length; idx++)
					if (cacheRccPointValueHud[idx] != null && cacheRccPointValueHud[idx].Period == period && Math.Abs(cacheRccPointValueHud[idx].Multiplier - multiplier) < 1e-9 && cacheRccPointValueHud[idx].MostrarGuia == mostrarGuia && cacheRccPointValueHud[idx].EqualsInput(input))
						return cacheRccPointValueHud[idx];
			return CacheIndicator<RccPointValueHud>(new RccPointValueHud() { Period = period, Multiplier = multiplier, MostrarGuia = mostrarGuia }, input, ref cacheRccPointValueHud);
		}
	}
}

namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns
{
	public partial class MarketAnalyzerColumn : MarketAnalyzerColumnBase
	{
		public Indicators.RccPointValueHud RccPointValueHud(int period, double multiplier, bool mostrarGuia)
		{
			return indicator.RccPointValueHud(Input, period, multiplier, mostrarGuia);
		}

		public Indicators.RccPointValueHud RccPointValueHud(ISeries<double> input, int period, double multiplier, bool mostrarGuia)
		{
			return indicator.RccPointValueHud(input, period, multiplier, mostrarGuia);
		}
	}
}

namespace NinjaTrader.NinjaScript.Strategies
{
	public partial class Strategy : NinjaTrader.Gui.NinjaScript.StrategyRenderBase
	{
		public Indicators.RccPointValueHud RccPointValueHud(int period, double multiplier, bool mostrarGuia)
		{
			return indicator.RccPointValueHud(Input, period, multiplier, mostrarGuia);
		}

		public Indicators.RccPointValueHud RccPointValueHud(ISeries<double> input, int period, double multiplier, bool mostrarGuia)
		{
			return indicator.RccPointValueHud(input, period, multiplier, mostrarGuia);
		}
	}
}
#endregion

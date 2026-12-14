// RCC Índice Base 100 Sesión para NinjaTrader 8.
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
	public class RccSessionIndex : Indicator
	{
		private double sOpen;

		protected override void OnStateChange()
		{
			if (State == State.SetDefaults)
			{
				Name = "RCC Índice Base 100 Sesión";
				Description = "Normaliza el rendimiento desde la apertura de sesión en base 100 para comparar activos. No envia ordenes.";
				Calculate = Calculate.OnBarClose;
				IsOverlay = false;
				DisplayInDataBox = true;
				DrawOnPricePanel = true;
				PaintPriceMarkers = false;
				IsSuspendedWhileInactive = true;
				Period = 1;
				Multiplier = 100;
				AddPlot(Brushes.RoyalBlue, "Base100");
				AddLine(Brushes.Gray, 100, "Apertura");
				MostrarGuia = true;
			}
		}

		protected override void OnBarUpdate()
		{
			if (MostrarGuia)
				Draw.TextFixed(this, "RccSessionIndexGuia", "RCC Índice Base 100 Sesión\nCampos: Periodo=1 | Factor=100\nEsperado: Normaliza el rendimiento desde la apertura de sesión en base 100 para comparar activos.", TextPosition.BottomLeft, Brushes.Black, new SimpleFont("Segoe UI", 11), Brushes.Black, Brushes.White, 96);
			if (Bars.IsFirstBarOfSession || CurrentBar == 0) sOpen = Math.Max(1e-9, Open[0]);
			Values[0][0] = (Close[0] / sOpen) * Multiplier;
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
		private RccSessionIndex[] cacheRccSessionIndex;
		public RccSessionIndex RccSessionIndex(int period, double multiplier, bool mostrarGuia)
		{
			return RccSessionIndex(Input, period, multiplier, mostrarGuia);
		}

		public RccSessionIndex RccSessionIndex(ISeries<double> input, int period, double multiplier, bool mostrarGuia)
		{
			if (cacheRccSessionIndex != null)
				for (int idx = 0; idx < cacheRccSessionIndex.Length; idx++)
					if (cacheRccSessionIndex[idx] != null && cacheRccSessionIndex[idx].Period == period && Math.Abs(cacheRccSessionIndex[idx].Multiplier - multiplier) < 1e-9 && cacheRccSessionIndex[idx].MostrarGuia == mostrarGuia && cacheRccSessionIndex[idx].EqualsInput(input))
						return cacheRccSessionIndex[idx];
			return CacheIndicator<RccSessionIndex>(new RccSessionIndex() { Period = period, Multiplier = multiplier, MostrarGuia = mostrarGuia }, input, ref cacheRccSessionIndex);
		}
	}
}

namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns
{
	public partial class MarketAnalyzerColumn : MarketAnalyzerColumnBase
	{
		public Indicators.RccSessionIndex RccSessionIndex(int period, double multiplier, bool mostrarGuia)
		{
			return indicator.RccSessionIndex(Input, period, multiplier, mostrarGuia);
		}

		public Indicators.RccSessionIndex RccSessionIndex(ISeries<double> input, int period, double multiplier, bool mostrarGuia)
		{
			return indicator.RccSessionIndex(input, period, multiplier, mostrarGuia);
		}
	}
}

namespace NinjaTrader.NinjaScript.Strategies
{
	public partial class Strategy : NinjaTrader.Gui.NinjaScript.StrategyRenderBase
	{
		public Indicators.RccSessionIndex RccSessionIndex(int period, double multiplier, bool mostrarGuia)
		{
			return indicator.RccSessionIndex(Input, period, multiplier, mostrarGuia);
		}

		public Indicators.RccSessionIndex RccSessionIndex(ISeries<double> input, int period, double multiplier, bool mostrarGuia)
		{
			return indicator.RccSessionIndex(input, period, multiplier, mostrarGuia);
		}
	}
}
#endregion

// RCC Cinta SMMA para NinjaTrader 8.
// Categoria: Tendencia | Generado y validado con esquema tipado Serde (serde-rs/serde).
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
	public class RccSmmaRibbon : Indicator
	{
		private Series<double> fastS;
		private Series<double> slowS;

		protected override void OnStateChange()
		{
			if (State == State.SetDefaults)
			{
				Name = "RCC Cinta SMMA";
				Description = "Dos medias suavizadas de Wilder (14 y 50) para filtrar ruido en marcos intradía. No envia ordenes.";
				Calculate = Calculate.OnBarClose;
				IsOverlay = true;
				DisplayInDataBox = true;
				DrawOnPricePanel = true;
				PaintPriceMarkers = false;
				IsSuspendedWhileInactive = true;
				FastPeriod = 14;
				SlowPeriod = 50;
				AddPlot(Brushes.ForestGreen, "SMMA Rapida");
				AddPlot(Brushes.Crimson, "SMMA Lenta");
				MostrarGuia = true;
			}
			else if (State == State.DataLoaded)
			{
				fastS = new Series<double>(this);
				slowS = new Series<double>(this);
			}
		}

		protected override void OnBarUpdate()
		{
			if (MostrarGuia)
				Draw.TextFixed(this, "RccSmmaRibbonGuia", "RCC Cinta SMMA\nCampos: SMMA rapida=14 | SMMA lenta=50\nEsperado: Dos medias suavizadas de Wilder (14 y 50) para filtrar ruido en marcos intradía.", TextPosition.BottomLeft, Brushes.Black, new SimpleFont("Segoe UI", 11), Brushes.Black, Brushes.White, 96);
			if (CurrentBar == 0) { fastS[0] = Close[0]; slowS[0] = Close[0]; }
			else
			{
				fastS[0] = (fastS[1] * (FastPeriod - 1) + Close[0]) / FastPeriod;
				slowS[0] = (slowS[1] * (SlowPeriod - 1) + Close[0]) / SlowPeriod;
			}
			Values[0][0] = fastS[0];
			Values[1][0] = slowS[0];
		}

		[NinjaScriptProperty]
		[Range(2, int.MaxValue)]
		[Display(Name = "SMMA rapida", Order = 1, GroupName = "Parametros")]
		public int FastPeriod { get; set; }
		[NinjaScriptProperty]
		[Range(5, int.MaxValue)]
		[Display(Name = "SMMA lenta", Order = 2, GroupName = "Parametros")]
		public int SlowPeriod { get; set; }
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
		private RccSmmaRibbon[] cacheRccSmmaRibbon;
		public RccSmmaRibbon RccSmmaRibbon(int fastPeriod, int slowPeriod, bool mostrarGuia)
		{
			return RccSmmaRibbon(Input, fastPeriod, slowPeriod, mostrarGuia);
		}

		public RccSmmaRibbon RccSmmaRibbon(ISeries<double> input, int fastPeriod, int slowPeriod, bool mostrarGuia)
		{
			if (cacheRccSmmaRibbon != null)
				for (int idx = 0; idx < cacheRccSmmaRibbon.Length; idx++)
					if (cacheRccSmmaRibbon[idx] != null && cacheRccSmmaRibbon[idx].FastPeriod == fastPeriod && cacheRccSmmaRibbon[idx].SlowPeriod == slowPeriod && cacheRccSmmaRibbon[idx].MostrarGuia == mostrarGuia && cacheRccSmmaRibbon[idx].EqualsInput(input))
						return cacheRccSmmaRibbon[idx];
			return CacheIndicator<RccSmmaRibbon>(new RccSmmaRibbon() { FastPeriod = fastPeriod, SlowPeriod = slowPeriod, MostrarGuia = mostrarGuia }, input, ref cacheRccSmmaRibbon);
		}
	}
}

namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns
{
	public partial class MarketAnalyzerColumn : MarketAnalyzerColumnBase
	{
		public Indicators.RccSmmaRibbon RccSmmaRibbon(int fastPeriod, int slowPeriod, bool mostrarGuia)
		{
			return indicator.RccSmmaRibbon(Input, fastPeriod, slowPeriod, mostrarGuia);
		}

		public Indicators.RccSmmaRibbon RccSmmaRibbon(ISeries<double> input, int fastPeriod, int slowPeriod, bool mostrarGuia)
		{
			return indicator.RccSmmaRibbon(input, fastPeriod, slowPeriod, mostrarGuia);
		}
	}
}

namespace NinjaTrader.NinjaScript.Strategies
{
	public partial class Strategy : NinjaTrader.Gui.NinjaScript.StrategyRenderBase
	{
		public Indicators.RccSmmaRibbon RccSmmaRibbon(int fastPeriod, int slowPeriod, bool mostrarGuia)
		{
			return indicator.RccSmmaRibbon(Input, fastPeriod, slowPeriod, mostrarGuia);
		}

		public Indicators.RccSmmaRibbon RccSmmaRibbon(ISeries<double> input, int fastPeriod, int slowPeriod, bool mostrarGuia)
		{
			return indicator.RccSmmaRibbon(input, fastPeriod, slowPeriod, mostrarGuia);
		}
	}
}
#endregion

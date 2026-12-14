// RCC Williams %R para NinjaTrader 8.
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
	public class RccWilliamsR : Indicator
	{
		protected override void OnStateChange()
		{
			if (State == State.SetDefaults)
			{
				Name = "RCC Williams %R";
				Description = "Oscilador rápido de rango (-100 a 0) con zonas clave en -20 y -80. No envia ordenes.";
				Calculate = Calculate.OnBarClose;
				IsOverlay = false;
				DisplayInDataBox = true;
				DrawOnPricePanel = true;
				PaintPriceMarkers = false;
				IsSuspendedWhileInactive = true;
				Period = 14;
				AddPlot(Brushes.RoyalBlue, "WilliamsR");
				AddLine(Brushes.Crimson, -20, "-20");
				AddLine(Brushes.ForestGreen, -80, "-80");
				MostrarGuia = true;
			}
		}

		protected override void OnBarUpdate()
		{
			if (MostrarGuia)
				Draw.TextFixed(this, "RccWilliamsRGuia", "RCC Williams %R\nCampos: Periodo=14\nEsperado: Oscilador rápido de rango (-100 a 0) con zonas clave en -20 y -80.", TextPosition.BottomLeft, Brushes.Black, new SimpleFont("Segoe UI", 11), Brushes.Black, Brushes.White, 96);
			if (CurrentBar < Period) return;
			Values[0][0] = WilliamsR(Period)[0];
		}

		[NinjaScriptProperty]
		[Range(2, int.MaxValue)]
		[Display(Name = "Periodo", Order = 1, GroupName = "Parametros")]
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
		private RccWilliamsR[] cacheRccWilliamsR;
		public RccWilliamsR RccWilliamsR(int period, bool mostrarGuia)
		{
			return RccWilliamsR(Input, period, mostrarGuia);
		}

		public RccWilliamsR RccWilliamsR(ISeries<double> input, int period, bool mostrarGuia)
		{
			if (cacheRccWilliamsR != null)
				for (int idx = 0; idx < cacheRccWilliamsR.Length; idx++)
					if (cacheRccWilliamsR[idx] != null && cacheRccWilliamsR[idx].Period == period && cacheRccWilliamsR[idx].MostrarGuia == mostrarGuia && cacheRccWilliamsR[idx].EqualsInput(input))
						return cacheRccWilliamsR[idx];
			return CacheIndicator<RccWilliamsR>(new RccWilliamsR() { Period = period, MostrarGuia = mostrarGuia }, input, ref cacheRccWilliamsR);
		}
	}
}

namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns
{
	public partial class MarketAnalyzerColumn : MarketAnalyzerColumnBase
	{
		public Indicators.RccWilliamsR RccWilliamsR(int period, bool mostrarGuia)
		{
			return indicator.RccWilliamsR(Input, period, mostrarGuia);
		}

		public Indicators.RccWilliamsR RccWilliamsR(ISeries<double> input, int period, bool mostrarGuia)
		{
			return indicator.RccWilliamsR(input, period, mostrarGuia);
		}
	}
}

namespace NinjaTrader.NinjaScript.Strategies
{
	public partial class Strategy : NinjaTrader.Gui.NinjaScript.StrategyRenderBase
	{
		public Indicators.RccWilliamsR RccWilliamsR(int period, bool mostrarGuia)
		{
			return indicator.RccWilliamsR(Input, period, mostrarGuia);
		}

		public Indicators.RccWilliamsR RccWilliamsR(ISeries<double> input, int period, bool mostrarGuia)
		{
			return indicator.RccWilliamsR(input, period, mostrarGuia);
		}
	}
}
#endregion

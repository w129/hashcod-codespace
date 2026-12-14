// RCC Patrón Three-Bar Play para NinjaTrader 8.
// Categoria: Velas | Generado y validado con esquema tipado Serde (serde-rs/serde).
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
	public class RccThreeBarPlay : Indicator
	{
		protected override void OnStateChange()
		{
			if (State == State.SetDefaults)
			{
				Name = "RCC Patrón Three-Bar Play";
				Description = "Detecta vela de ignición, barra de pausa contenida y ruptura de continuación. No envia ordenes.";
				Calculate = Calculate.OnBarClose;
				IsOverlay = true;
				DisplayInDataBox = true;
				DrawOnPricePanel = true;
				PaintPriceMarkers = false;
				IsSuspendedWhileInactive = true;
				AtrPeriod = 14;
				AddPlot(new Stroke(Brushes.ForestGreen, 3), PlotStyle.TriangleUp, "Bull3BP");
				AddPlot(new Stroke(Brushes.Crimson, 3), PlotStyle.TriangleDown, "Bear3BP");
				MostrarGuia = true;
			}
		}

		protected override void OnBarUpdate()
		{
			if (MostrarGuia)
				Draw.TextFixed(this, "RccThreeBarPlayGuia", "RCC Patrón Three-Bar Play\nCampos: Periodo ATR=14\nEsperado: Detecta vela de ignición, barra de pausa contenida y ruptura de continuación.", TextPosition.BottomLeft, Brushes.Black, new SimpleFont("Segoe UI", 11), Brushes.Black, Brushes.White, 96);
			if (CurrentBar < AtrPeriod + 2) return;
			double atr = ATR(AtrPeriod)[2];
			bool bullIgnite = (Close[2] - Open[2]) > atr * 0.9;
			bool bearIgnite = (Open[2] - Close[2]) > atr * 0.9;
			bool pause = High[1] <= High[2] && Low[1] >= Low[2];
			if (bullIgnite && pause && Close[0] > High[1]) Values[0][0] = Low[0] - TickSize * 3;
			else if (bearIgnite && pause && Close[0] < Low[1]) Values[1][0] = High[0] + TickSize * 3;
		}

		[NinjaScriptProperty]
		[Range(3, int.MaxValue)]
		[Display(Name = "Periodo ATR", Order = 1, GroupName = "Parametros")]
		public int AtrPeriod { get; set; }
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
		private RccThreeBarPlay[] cacheRccThreeBarPlay;
		public RccThreeBarPlay RccThreeBarPlay(int atrPeriod, bool mostrarGuia)
		{
			return RccThreeBarPlay(Input, atrPeriod, mostrarGuia);
		}

		public RccThreeBarPlay RccThreeBarPlay(ISeries<double> input, int atrPeriod, bool mostrarGuia)
		{
			if (cacheRccThreeBarPlay != null)
				for (int idx = 0; idx < cacheRccThreeBarPlay.Length; idx++)
					if (cacheRccThreeBarPlay[idx] != null && cacheRccThreeBarPlay[idx].AtrPeriod == atrPeriod && cacheRccThreeBarPlay[idx].MostrarGuia == mostrarGuia && cacheRccThreeBarPlay[idx].EqualsInput(input))
						return cacheRccThreeBarPlay[idx];
			return CacheIndicator<RccThreeBarPlay>(new RccThreeBarPlay() { AtrPeriod = atrPeriod, MostrarGuia = mostrarGuia }, input, ref cacheRccThreeBarPlay);
		}
	}
}

namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns
{
	public partial class MarketAnalyzerColumn : MarketAnalyzerColumnBase
	{
		public Indicators.RccThreeBarPlay RccThreeBarPlay(int atrPeriod, bool mostrarGuia)
		{
			return indicator.RccThreeBarPlay(Input, atrPeriod, mostrarGuia);
		}

		public Indicators.RccThreeBarPlay RccThreeBarPlay(ISeries<double> input, int atrPeriod, bool mostrarGuia)
		{
			return indicator.RccThreeBarPlay(input, atrPeriod, mostrarGuia);
		}
	}
}

namespace NinjaTrader.NinjaScript.Strategies
{
	public partial class Strategy : NinjaTrader.Gui.NinjaScript.StrategyRenderBase
	{
		public Indicators.RccThreeBarPlay RccThreeBarPlay(int atrPeriod, bool mostrarGuia)
		{
			return indicator.RccThreeBarPlay(Input, atrPeriod, mostrarGuia);
		}

		public Indicators.RccThreeBarPlay RccThreeBarPlay(ISeries<double> input, int atrPeriod, bool mostrarGuia)
		{
			return indicator.RccThreeBarPlay(input, atrPeriod, mostrarGuia);
		}
	}
}
#endregion

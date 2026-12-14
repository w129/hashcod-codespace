// RCC Order Blocks Proxy para NinjaTrader 8.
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
	public class RccOrderBlock : Indicator
	{
		private double lastBullOb;
		private double lastBearOb;

		protected override void OnStateChange()
		{
			if (State == State.SetDefaults)
			{
				Name = "RCC Order Blocks Proxy";
				Description = "Marca la última vela contraria previa a un desplazamiento impulsivo superior a 1.8 ATR. No envia ordenes.";
				Calculate = Calculate.OnBarClose;
				IsOverlay = true;
				DisplayInDataBox = true;
				DrawOnPricePanel = true;
				PaintPriceMarkers = false;
				IsSuspendedWhileInactive = true;
				AtrPeriod = 14;
				ImpulseMult = 1.8;
				AddPlot(Brushes.ForestGreen, "BullOB");
				AddPlot(Brushes.Crimson, "BearOB");
				MostrarGuia = true;
			}
		}

		protected override void OnBarUpdate()
		{
			if (MostrarGuia)
				Draw.TextFixed(this, "RccOrderBlockGuia", "RCC Order Blocks Proxy\nCampos: Periodo ATR=14 | Mult impulso=1.8\nEsperado: Marca la última vela contraria previa a un desplazamiento impulsivo superior a 1.8 ATR.", TextPosition.BottomLeft, Brushes.Black, new SimpleFont("Segoe UI", 11), Brushes.Black, Brushes.White, 96);
			if (CurrentBar < AtrPeriod + 2) return;
			double atr = ATR(AtrPeriod)[0];
			if ((Close[0] - Open[0]) >= atr * ImpulseMult && Close[1] < Open[1]) lastBullOb = Open[1];
			if ((Open[0] - Close[0]) >= atr * ImpulseMult && Close[1] > Open[1]) lastBearOb = Open[1];
			if (lastBullOb > 0) Values[0][0] = lastBullOb;
			if (lastBearOb > 0) Values[1][0] = lastBearOb;
		}

		[NinjaScriptProperty]
		[Range(3, int.MaxValue)]
		[Display(Name = "Periodo ATR", Order = 1, GroupName = "Parametros")]
		public int AtrPeriod { get; set; }
		[NinjaScriptProperty]
		[Range(1.0, double.MaxValue)]
		[Display(Name = "Mult impulso", Order = 2, GroupName = "Parametros")]
		public double ImpulseMult { get; set; }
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
		private RccOrderBlock[] cacheRccOrderBlock;
		public RccOrderBlock RccOrderBlock(int atrPeriod, double impulseMult, bool mostrarGuia)
		{
			return RccOrderBlock(Input, atrPeriod, impulseMult, mostrarGuia);
		}

		public RccOrderBlock RccOrderBlock(ISeries<double> input, int atrPeriod, double impulseMult, bool mostrarGuia)
		{
			if (cacheRccOrderBlock != null)
				for (int idx = 0; idx < cacheRccOrderBlock.Length; idx++)
					if (cacheRccOrderBlock[idx] != null && cacheRccOrderBlock[idx].AtrPeriod == atrPeriod && Math.Abs(cacheRccOrderBlock[idx].ImpulseMult - impulseMult) < 1e-9 && cacheRccOrderBlock[idx].MostrarGuia == mostrarGuia && cacheRccOrderBlock[idx].EqualsInput(input))
						return cacheRccOrderBlock[idx];
			return CacheIndicator<RccOrderBlock>(new RccOrderBlock() { AtrPeriod = atrPeriod, ImpulseMult = impulseMult, MostrarGuia = mostrarGuia }, input, ref cacheRccOrderBlock);
		}
	}
}

namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns
{
	public partial class MarketAnalyzerColumn : MarketAnalyzerColumnBase
	{
		public Indicators.RccOrderBlock RccOrderBlock(int atrPeriod, double impulseMult, bool mostrarGuia)
		{
			return indicator.RccOrderBlock(Input, atrPeriod, impulseMult, mostrarGuia);
		}

		public Indicators.RccOrderBlock RccOrderBlock(ISeries<double> input, int atrPeriod, double impulseMult, bool mostrarGuia)
		{
			return indicator.RccOrderBlock(input, atrPeriod, impulseMult, mostrarGuia);
		}
	}
}

namespace NinjaTrader.NinjaScript.Strategies
{
	public partial class Strategy : NinjaTrader.Gui.NinjaScript.StrategyRenderBase
	{
		public Indicators.RccOrderBlock RccOrderBlock(int atrPeriod, double impulseMult, bool mostrarGuia)
		{
			return indicator.RccOrderBlock(Input, atrPeriod, impulseMult, mostrarGuia);
		}

		public Indicators.RccOrderBlock RccOrderBlock(ISeries<double> input, int atrPeriod, double impulseMult, bool mostrarGuia)
		{
			return indicator.RccOrderBlock(input, atrPeriod, impulseMult, mostrarGuia);
		}
	}
}
#endregion

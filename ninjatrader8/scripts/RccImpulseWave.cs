// RCC Velas de Impulso ATR para NinjaTrader 8.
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
	public class RccImpulseWave : Indicator
	{
		protected override void OnStateChange()
		{
			if (State == State.SetDefaults)
			{
				Name = "RCC Velas de Impulso ATR";
				Description = "Resalta desplazamientos fuertes cuyo cuerpo supera 1.6 veces el ATR. No envia ordenes.";
				Calculate = Calculate.OnBarClose;
				IsOverlay = true;
				DisplayInDataBox = true;
				DrawOnPricePanel = true;
				PaintPriceMarkers = false;
				IsSuspendedWhileInactive = true;
				AtrPeriod = 14;
				Multiplier = 1.6;
				AddPlot(new Stroke(Brushes.ForestGreen, 3), PlotStyle.TriangleUp, "ImpBull");
				AddPlot(new Stroke(Brushes.Crimson, 3), PlotStyle.TriangleDown, "ImpBear");
				MostrarGuia = true;
			}
		}

		protected override void OnBarUpdate()
		{
			if (MostrarGuia)
				Draw.TextFixed(this, "RccImpulseWaveGuia", "RCC Velas de Impulso ATR\nCampos: Periodo ATR=14 | Mult ATR=1.6\nEsperado: Resalta desplazamientos fuertes cuyo cuerpo supera 1.6 veces el ATR.", TextPosition.BottomLeft, Brushes.Black, new SimpleFont("Segoe UI", 11), Brushes.Black, Brushes.White, 96);
			if (CurrentBar < AtrPeriod) return;
			double body = Math.Abs(Close[0] - Open[0]);
			if (body < ATR(AtrPeriod)[0] * Multiplier) return;
			if (Close[0] > Open[0]) Values[0][0] = Low[0] - TickSize * 3;
			else Values[1][0] = High[0] + TickSize * 3;
		}

		[NinjaScriptProperty]
		[Range(3, int.MaxValue)]
		[Display(Name = "Periodo ATR", Order = 1, GroupName = "Parametros")]
		public int AtrPeriod { get; set; }
		[NinjaScriptProperty]
		[Range(1.0, double.MaxValue)]
		[Display(Name = "Mult ATR", Order = 2, GroupName = "Parametros")]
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
		private RccImpulseWave[] cacheRccImpulseWave;
		public RccImpulseWave RccImpulseWave(int atrPeriod, double multiplier, bool mostrarGuia)
		{
			return RccImpulseWave(Input, atrPeriod, multiplier, mostrarGuia);
		}

		public RccImpulseWave RccImpulseWave(ISeries<double> input, int atrPeriod, double multiplier, bool mostrarGuia)
		{
			if (cacheRccImpulseWave != null)
				for (int idx = 0; idx < cacheRccImpulseWave.Length; idx++)
					if (cacheRccImpulseWave[idx] != null && cacheRccImpulseWave[idx].AtrPeriod == atrPeriod && Math.Abs(cacheRccImpulseWave[idx].Multiplier - multiplier) < 1e-9 && cacheRccImpulseWave[idx].MostrarGuia == mostrarGuia && cacheRccImpulseWave[idx].EqualsInput(input))
						return cacheRccImpulseWave[idx];
			return CacheIndicator<RccImpulseWave>(new RccImpulseWave() { AtrPeriod = atrPeriod, Multiplier = multiplier, MostrarGuia = mostrarGuia }, input, ref cacheRccImpulseWave);
		}
	}
}

namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns
{
	public partial class MarketAnalyzerColumn : MarketAnalyzerColumnBase
	{
		public Indicators.RccImpulseWave RccImpulseWave(int atrPeriod, double multiplier, bool mostrarGuia)
		{
			return indicator.RccImpulseWave(Input, atrPeriod, multiplier, mostrarGuia);
		}

		public Indicators.RccImpulseWave RccImpulseWave(ISeries<double> input, int atrPeriod, double multiplier, bool mostrarGuia)
		{
			return indicator.RccImpulseWave(input, atrPeriod, multiplier, mostrarGuia);
		}
	}
}

namespace NinjaTrader.NinjaScript.Strategies
{
	public partial class Strategy : NinjaTrader.Gui.NinjaScript.StrategyRenderBase
	{
		public Indicators.RccImpulseWave RccImpulseWave(int atrPeriod, double multiplier, bool mostrarGuia)
		{
			return indicator.RccImpulseWave(Input, atrPeriod, multiplier, mostrarGuia);
		}

		public Indicators.RccImpulseWave RccImpulseWave(ISeries<double> input, int atrPeriod, double multiplier, bool mostrarGuia)
		{
			return indicator.RccImpulseWave(input, atrPeriod, multiplier, mostrarGuia);
		}
	}
}
#endregion

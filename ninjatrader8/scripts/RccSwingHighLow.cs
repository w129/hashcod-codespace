// RCC Swings Fractales para NinjaTrader 8.
// Categoria: Estructura | Generado y validado con esquema tipado Serde (serde-rs/serde).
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
	public class RccSwingHighLow : Indicator
	{
		private double lastSwingH;
		private double lastSwingL;

		protected override void OnStateChange()
		{
			if (State == State.SetDefaults)
			{
				Name = "RCC Swings Fractales";
				Description = "Detecta y traza los últimos pivotes estructurales Swing High y Swing Low confirmados. No envia ordenes.";
				Calculate = Calculate.OnBarClose;
				IsOverlay = true;
				DisplayInDataBox = true;
				DrawOnPricePanel = true;
				PaintPriceMarkers = false;
				IsSuspendedWhileInactive = true;
				Strength = 5;
				AddPlot(Brushes.Crimson, "SwingHigh");
				AddPlot(Brushes.ForestGreen, "SwingLow");
				MostrarGuia = true;
			}
		}

		protected override void OnBarUpdate()
		{
			if (MostrarGuia)
				Draw.TextFixed(this, "RccSwingHighLowGuia", "RCC Swings Fractales\nCampos: Fuerza fractal=5\nEsperado: Detecta y traza los últimos pivotes estructurales Swing High y Swing Low confirmados.", TextPosition.BottomLeft, Brushes.Black, new SimpleFont("Segoe UI", 11), Brushes.Black, Brushes.White, 96);
			if (CurrentBar < Strength * 2 + 1) return;
			bool isH = true, isL = true;
			double pivotH = High[Strength], pivotL = Low[Strength];
			for (int i = 0; i <= Strength * 2; i++)
			{
				if (i == Strength) continue;
				if (High[i] >= pivotH) isH = false;
				if (Low[i] <= pivotL) isL = false;
			}
			if (isH) lastSwingH = pivotH;
			if (isL) lastSwingL = pivotL;
			if (lastSwingH > 0) Values[0][0] = lastSwingH;
			if (lastSwingL > 0) Values[1][0] = lastSwingL;
		}

		[NinjaScriptProperty]
		[Range(2, int.MaxValue)]
		[Display(Name = "Fuerza fractal", Order = 1, GroupName = "Parametros")]
		public int Strength { get; set; }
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
		private RccSwingHighLow[] cacheRccSwingHighLow;
		public RccSwingHighLow RccSwingHighLow(int strength, bool mostrarGuia)
		{
			return RccSwingHighLow(Input, strength, mostrarGuia);
		}

		public RccSwingHighLow RccSwingHighLow(ISeries<double> input, int strength, bool mostrarGuia)
		{
			if (cacheRccSwingHighLow != null)
				for (int idx = 0; idx < cacheRccSwingHighLow.Length; idx++)
					if (cacheRccSwingHighLow[idx] != null && cacheRccSwingHighLow[idx].Strength == strength && cacheRccSwingHighLow[idx].MostrarGuia == mostrarGuia && cacheRccSwingHighLow[idx].EqualsInput(input))
						return cacheRccSwingHighLow[idx];
			return CacheIndicator<RccSwingHighLow>(new RccSwingHighLow() { Strength = strength, MostrarGuia = mostrarGuia }, input, ref cacheRccSwingHighLow);
		}
	}
}

namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns
{
	public partial class MarketAnalyzerColumn : MarketAnalyzerColumnBase
	{
		public Indicators.RccSwingHighLow RccSwingHighLow(int strength, bool mostrarGuia)
		{
			return indicator.RccSwingHighLow(Input, strength, mostrarGuia);
		}

		public Indicators.RccSwingHighLow RccSwingHighLow(ISeries<double> input, int strength, bool mostrarGuia)
		{
			return indicator.RccSwingHighLow(input, strength, mostrarGuia);
		}
	}
}

namespace NinjaTrader.NinjaScript.Strategies
{
	public partial class Strategy : NinjaTrader.Gui.NinjaScript.StrategyRenderBase
	{
		public Indicators.RccSwingHighLow RccSwingHighLow(int strength, bool mostrarGuia)
		{
			return indicator.RccSwingHighLow(Input, strength, mostrarGuia);
		}

		public Indicators.RccSwingHighLow RccSwingHighLow(ISeries<double> input, int strength, bool mostrarGuia)
		{
			return indicator.RccSwingHighLow(input, strength, mostrarGuia);
		}
	}
}
#endregion

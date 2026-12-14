// RCC Balance of Power para NinjaTrader 8.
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
	public class RccBopPressure : Indicator
	{
		protected override void OnStateChange()
		{
			if (State == State.SetDefaults)
			{
				Name = "RCC Balance of Power";
				Description = "Mide el dominio comprador/vendedor por vela suavizado con SMA. No envia ordenes.";
				Calculate = Calculate.OnBarClose;
				IsOverlay = false;
				DisplayInDataBox = true;
				DrawOnPricePanel = true;
				PaintPriceMarkers = false;
				IsSuspendedWhileInactive = true;
				Smooth = 14;
				AddPlot(new Stroke(Brushes.RoyalBlue, 2), PlotStyle.Bar, "BOP");
				AddLine(Brushes.Gray, 0, "Cero");
				MostrarGuia = true;
			}
		}

		protected override void OnBarUpdate()
		{
			if (MostrarGuia)
				Draw.TextFixed(this, "RccBopPressureGuia", "RCC Balance of Power\nCampos: Suavizado BOP=14\nEsperado: Mide el dominio comprador/vendedor por vela suavizado con SMA.", TextPosition.BottomLeft, Brushes.Black, new SimpleFont("Segoe UI", 11), Brushes.Black, Brushes.White, 96);
			if (CurrentBar < Smooth) return;
			double v = BOP(Smooth)[0];
			Values[0][0] = v;
			PlotBrushes[0][0] = v >= 0 ? Brushes.ForestGreen : Brushes.Crimson;
		}

		[NinjaScriptProperty]
		[Range(1, int.MaxValue)]
		[Display(Name = "Suavizado BOP", Order = 1, GroupName = "Parametros")]
		public int Smooth { get; set; }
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
		private RccBopPressure[] cacheRccBopPressure;
		public RccBopPressure RccBopPressure(int smooth, bool mostrarGuia)
		{
			return RccBopPressure(Input, smooth, mostrarGuia);
		}

		public RccBopPressure RccBopPressure(ISeries<double> input, int smooth, bool mostrarGuia)
		{
			if (cacheRccBopPressure != null)
				for (int idx = 0; idx < cacheRccBopPressure.Length; idx++)
					if (cacheRccBopPressure[idx] != null && cacheRccBopPressure[idx].Smooth == smooth && cacheRccBopPressure[idx].MostrarGuia == mostrarGuia && cacheRccBopPressure[idx].EqualsInput(input))
						return cacheRccBopPressure[idx];
			return CacheIndicator<RccBopPressure>(new RccBopPressure() { Smooth = smooth, MostrarGuia = mostrarGuia }, input, ref cacheRccBopPressure);
		}
	}
}

namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns
{
	public partial class MarketAnalyzerColumn : MarketAnalyzerColumnBase
	{
		public Indicators.RccBopPressure RccBopPressure(int smooth, bool mostrarGuia)
		{
			return indicator.RccBopPressure(Input, smooth, mostrarGuia);
		}

		public Indicators.RccBopPressure RccBopPressure(ISeries<double> input, int smooth, bool mostrarGuia)
		{
			return indicator.RccBopPressure(input, smooth, mostrarGuia);
		}
	}
}

namespace NinjaTrader.NinjaScript.Strategies
{
	public partial class Strategy : NinjaTrader.Gui.NinjaScript.StrategyRenderBase
	{
		public Indicators.RccBopPressure RccBopPressure(int smooth, bool mostrarGuia)
		{
			return indicator.RccBopPressure(Input, smooth, mostrarGuia);
		}

		public Indicators.RccBopPressure RccBopPressure(ISeries<double> input, int smooth, bool mostrarGuia)
		{
			return indicator.RccBopPressure(input, smooth, mostrarGuia);
		}
	}
}
#endregion

// RCC Secado de Volumen para NinjaTrader 8.
// Categoria: Volumen | Generado y validado con esquema tipado Serde (serde-rs/serde).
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
	public class RccDryUpVolume : Indicator
	{
		protected override void OnStateChange()
		{
			if (State == State.SetDefaults)
			{
				Name = "RCC Secado de Volumen";
				Description = "Identifica retrocesos con volumen inferior al 45% de la media (baja oferta/demanda). No envia ordenes.";
				Calculate = Calculate.OnBarClose;
				IsOverlay = true;
				DisplayInDataBox = true;
				DrawOnPricePanel = true;
				PaintPriceMarkers = false;
				IsSuspendedWhileInactive = true;
				Period = 20;
				LowMult = 0.45;
				AddPlot(new Stroke(Brushes.SteelBlue, 3), PlotStyle.Dot, "DryUp");
				MostrarGuia = true;
			}
		}

		protected override void OnBarUpdate()
		{
			if (MostrarGuia)
				Draw.TextFixed(this, "RccDryUpVolumeGuia", "RCC Secado de Volumen\nCampos: Periodo=20 | Fraccion maxima=0.45\nEsperado: Identifica retrocesos con volumen inferior al 45% de la media (baja oferta/demanda).", TextPosition.BottomLeft, Brushes.Black, new SimpleFont("Segoe UI", 11), Brushes.Black, Brushes.White, 96);
			if (CurrentBar < Period) return;
			double avgV = Math.Max(1.0, SMA(Volume, Period)[0]);
			if (Volume[0] <= avgV * LowMult) Values[0][0] = Low[0] - TickSize * 3;
		}

		[NinjaScriptProperty]
		[Range(3, int.MaxValue)]
		[Display(Name = "Periodo", Order = 1, GroupName = "Parametros")]
		public int Period { get; set; }
		[NinjaScriptProperty]
		[Range(0.1, double.MaxValue)]
		[Display(Name = "Fraccion maxima", Order = 2, GroupName = "Parametros")]
		public double LowMult { get; set; }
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
		private RccDryUpVolume[] cacheRccDryUpVolume;
		public RccDryUpVolume RccDryUpVolume(int period, double lowMult, bool mostrarGuia)
		{
			return RccDryUpVolume(Input, period, lowMult, mostrarGuia);
		}

		public RccDryUpVolume RccDryUpVolume(ISeries<double> input, int period, double lowMult, bool mostrarGuia)
		{
			if (cacheRccDryUpVolume != null)
				for (int idx = 0; idx < cacheRccDryUpVolume.Length; idx++)
					if (cacheRccDryUpVolume[idx] != null && cacheRccDryUpVolume[idx].Period == period && Math.Abs(cacheRccDryUpVolume[idx].LowMult - lowMult) < 1e-9 && cacheRccDryUpVolume[idx].MostrarGuia == mostrarGuia && cacheRccDryUpVolume[idx].EqualsInput(input))
						return cacheRccDryUpVolume[idx];
			return CacheIndicator<RccDryUpVolume>(new RccDryUpVolume() { Period = period, LowMult = lowMult, MostrarGuia = mostrarGuia }, input, ref cacheRccDryUpVolume);
		}
	}
}

namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns
{
	public partial class MarketAnalyzerColumn : MarketAnalyzerColumnBase
	{
		public Indicators.RccDryUpVolume RccDryUpVolume(int period, double lowMult, bool mostrarGuia)
		{
			return indicator.RccDryUpVolume(Input, period, lowMult, mostrarGuia);
		}

		public Indicators.RccDryUpVolume RccDryUpVolume(ISeries<double> input, int period, double lowMult, bool mostrarGuia)
		{
			return indicator.RccDryUpVolume(input, period, lowMult, mostrarGuia);
		}
	}
}

namespace NinjaTrader.NinjaScript.Strategies
{
	public partial class Strategy : NinjaTrader.Gui.NinjaScript.StrategyRenderBase
	{
		public Indicators.RccDryUpVolume RccDryUpVolume(int period, double lowMult, bool mostrarGuia)
		{
			return indicator.RccDryUpVolume(Input, period, lowMult, mostrarGuia);
		}

		public Indicators.RccDryUpVolume RccDryUpVolume(ISeries<double> input, int period, double lowMult, bool mostrarGuia)
		{
			return indicator.RccDryUpVolume(input, period, lowMult, mostrarGuia);
		}
	}
}
#endregion

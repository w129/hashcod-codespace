// RCC Volatilidad Histórica para NinjaTrader 8.
// Categoria: Volatilidad | Generado y validado con esquema tipado Serde (serde-rs/serde).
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
	public class RccHistoricalVol : Indicator
	{
		private Series<double> logRet;

		protected override void OnStateChange()
		{
			if (State == State.SetDefaults)
			{
				Name = "RCC Volatilidad Histórica";
				Description = "Desviación estándar anualizada de los retornos logarítmicos en ventana móvil. No envia ordenes.";
				Calculate = Calculate.OnBarClose;
				IsOverlay = false;
				DisplayInDataBox = true;
				DrawOnPricePanel = true;
				PaintPriceMarkers = false;
				IsSuspendedWhileInactive = true;
				Period = 20;
				AddPlot(Brushes.DeepSkyBlue, "HV%");
				MostrarGuia = true;
			}
			else if (State == State.DataLoaded)
			{
				logRet = new Series<double>(this);
			}
		}

		protected override void OnBarUpdate()
		{
			if (MostrarGuia)
				Draw.TextFixed(this, "RccHistoricalVolGuia", "RCC Volatilidad Histórica\nCampos: Ventana retornos=20\nEsperado: Desviación estándar anualizada de los retornos logarítmicos en ventana móvil.", TextPosition.BottomLeft, Brushes.Black, new SimpleFont("Segoe UI", 11), Brushes.Black, Brushes.White, 96);
			if (CurrentBar == 0 || Close[1] <= 0 || Close[0] <= 0) { logRet[0] = 0; return; }
			logRet[0] = Math.Log(Close[0] / Close[1]);
			if (CurrentBar < Period + 1) return;
			Values[0][0] = StdDev(logRet, Period)[0] * Math.Sqrt(252.0) * 100.0;
		}

		[NinjaScriptProperty]
		[Range(5, int.MaxValue)]
		[Display(Name = "Ventana retornos", Order = 1, GroupName = "Parametros")]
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
		private RccHistoricalVol[] cacheRccHistoricalVol;
		public RccHistoricalVol RccHistoricalVol(int period, bool mostrarGuia)
		{
			return RccHistoricalVol(Input, period, mostrarGuia);
		}

		public RccHistoricalVol RccHistoricalVol(ISeries<double> input, int period, bool mostrarGuia)
		{
			if (cacheRccHistoricalVol != null)
				for (int idx = 0; idx < cacheRccHistoricalVol.Length; idx++)
					if (cacheRccHistoricalVol[idx] != null && cacheRccHistoricalVol[idx].Period == period && cacheRccHistoricalVol[idx].MostrarGuia == mostrarGuia && cacheRccHistoricalVol[idx].EqualsInput(input))
						return cacheRccHistoricalVol[idx];
			return CacheIndicator<RccHistoricalVol>(new RccHistoricalVol() { Period = period, MostrarGuia = mostrarGuia }, input, ref cacheRccHistoricalVol);
		}
	}
}

namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns
{
	public partial class MarketAnalyzerColumn : MarketAnalyzerColumnBase
	{
		public Indicators.RccHistoricalVol RccHistoricalVol(int period, bool mostrarGuia)
		{
			return indicator.RccHistoricalVol(Input, period, mostrarGuia);
		}

		public Indicators.RccHistoricalVol RccHistoricalVol(ISeries<double> input, int period, bool mostrarGuia)
		{
			return indicator.RccHistoricalVol(input, period, mostrarGuia);
		}
	}
}

namespace NinjaTrader.NinjaScript.Strategies
{
	public partial class Strategy : NinjaTrader.Gui.NinjaScript.StrategyRenderBase
	{
		public Indicators.RccHistoricalVol RccHistoricalVol(int period, bool mostrarGuia)
		{
			return indicator.RccHistoricalVol(Input, period, mostrarGuia);
		}

		public Indicators.RccHistoricalVol RccHistoricalVol(ISeries<double> input, int period, bool mostrarGuia)
		{
			return indicator.RccHistoricalVol(input, period, mostrarGuia);
		}
	}
}
#endregion

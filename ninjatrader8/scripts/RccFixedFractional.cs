// RCC Tabla Riesgo Fraccional para NinjaTrader 8.
// Categoria: Riesgo | Generado y validado con esquema tipado Serde (serde-rs/serde).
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
	public class RccFixedFractional : Indicator
	{
		protected override void OnStateChange()
		{
			if (State == State.SetDefaults)
			{
				Name = "RCC Tabla Riesgo Fraccional";
				Description = "Muestra contratos exactos para 0.25%, 0.50% y 1.00% de riesgo con el stop actual. No envia ordenes.";
				Calculate = Calculate.OnBarClose;
				IsOverlay = true;
				DisplayInDataBox = true;
				DrawOnPricePanel = true;
				PaintPriceMarkers = false;
				IsSuspendedWhileInactive = true;
				ParamA = 50000;
				ParamB = 20;
				ParamC = 0.5;
				MostrarGuia = true;
			}
		}

		protected override void OnBarUpdate()
		{
			if (MostrarGuia)
				Draw.TextFixed(this, "RccFixedFractionalGuia", "RCC Tabla Riesgo Fraccional\nCampos: Parametro principal=50000 | Parametro secundario=20 | Parametro auxiliar=0.5\nEsperado: Muestra contratos exactos para 0.25%, 0.50% y 1.00% de riesgo con el stop actual.", TextPosition.BottomLeft, Brushes.Black, new SimpleFont("Segoe UI", 11), Brushes.Black, Brushes.White, 96);
			double risk1 = Math.Max(1e-6, ParamB * Instrument.MasterInstrument.PointValue);
			int c25 = (int)Math.Floor((ParamA * 0.0025) / risk1);
			int c50 = (int)Math.Floor((ParamA * 0.0050) / risk1);
			int c100 = (int)Math.Floor((ParamA * 0.0100) / risk1);
			string txt = string.Format(CultureInfo.InvariantCulture, "0.25%: {0} cts | 0.50%: {1} cts | 1.00%: {2} cts", c25, c50, c100);
			Draw.TextFixed(this, "RccFixedFractional", txt, TextPosition.TopRight, Brushes.Black, new SimpleFont("Segoe UI", 12), Brushes.Black, Brushes.White, 96);
		}

		[NinjaScriptProperty]
		[Range(0.01, double.MaxValue)]
		[Display(Name = "Parametro principal", Order = 1, GroupName = "Parametros")]
		public double ParamA { get; set; }
		[NinjaScriptProperty]
		[Range(0, double.MaxValue)]
		[Display(Name = "Parametro secundario", Order = 2, GroupName = "Parametros")]
		public double ParamB { get; set; }
		[NinjaScriptProperty]
		[Range(0, double.MaxValue)]
		[Display(Name = "Parametro auxiliar", Order = 3, GroupName = "Parametros")]
		public double ParamC { get; set; }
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
		private RccFixedFractional[] cacheRccFixedFractional;
		public RccFixedFractional RccFixedFractional(double paramA, double paramB, double paramC, bool mostrarGuia)
		{
			return RccFixedFractional(Input, paramA, paramB, paramC, mostrarGuia);
		}

		public RccFixedFractional RccFixedFractional(ISeries<double> input, double paramA, double paramB, double paramC, bool mostrarGuia)
		{
			if (cacheRccFixedFractional != null)
				for (int idx = 0; idx < cacheRccFixedFractional.Length; idx++)
					if (cacheRccFixedFractional[idx] != null && Math.Abs(cacheRccFixedFractional[idx].ParamA - paramA) < 1e-9 && Math.Abs(cacheRccFixedFractional[idx].ParamB - paramB) < 1e-9 && Math.Abs(cacheRccFixedFractional[idx].ParamC - paramC) < 1e-9 && cacheRccFixedFractional[idx].MostrarGuia == mostrarGuia && cacheRccFixedFractional[idx].EqualsInput(input))
						return cacheRccFixedFractional[idx];
			return CacheIndicator<RccFixedFractional>(new RccFixedFractional() { ParamA = paramA, ParamB = paramB, ParamC = paramC, MostrarGuia = mostrarGuia }, input, ref cacheRccFixedFractional);
		}
	}
}

namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns
{
	public partial class MarketAnalyzerColumn : MarketAnalyzerColumnBase
	{
		public Indicators.RccFixedFractional RccFixedFractional(double paramA, double paramB, double paramC, bool mostrarGuia)
		{
			return indicator.RccFixedFractional(Input, paramA, paramB, paramC, mostrarGuia);
		}

		public Indicators.RccFixedFractional RccFixedFractional(ISeries<double> input, double paramA, double paramB, double paramC, bool mostrarGuia)
		{
			return indicator.RccFixedFractional(input, paramA, paramB, paramC, mostrarGuia);
		}
	}
}

namespace NinjaTrader.NinjaScript.Strategies
{
	public partial class Strategy : NinjaTrader.Gui.NinjaScript.StrategyRenderBase
	{
		public Indicators.RccFixedFractional RccFixedFractional(double paramA, double paramB, double paramC, bool mostrarGuia)
		{
			return indicator.RccFixedFractional(Input, paramA, paramB, paramC, mostrarGuia);
		}

		public Indicators.RccFixedFractional RccFixedFractional(ISeries<double> input, double paramA, double paramB, double paramC, bool mostrarGuia)
		{
			return indicator.RccFixedFractional(input, paramA, paramB, paramC, mostrarGuia);
		}
	}
}
#endregion

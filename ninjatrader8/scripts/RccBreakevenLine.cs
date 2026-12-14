// RCC Nivel Break Even + Fee para NinjaTrader 8.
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
	public class RccBreakevenLine : Indicator
	{
		protected override void OnStateChange()
		{
			if (State == State.SetDefaults)
			{
				Name = "RCC Nivel Break Even + Fee";
				Description = "Calcula los ticks necesarios para cubrir comisiones ida y vuelta al mover a break even. No envia ordenes.";
				Calculate = Calculate.OnBarClose;
				IsOverlay = true;
				DisplayInDataBox = true;
				DrawOnPricePanel = true;
				PaintPriceMarkers = false;
				IsSuspendedWhileInactive = true;
				ParamA = 4.5;
				ParamB = 1;
				ParamC = 0;
				MostrarGuia = true;
			}
		}

		protected override void OnBarUpdate()
		{
			if (MostrarGuia)
				Draw.TextFixed(this, "RccBreakevenLineGuia", "RCC Nivel Break Even + Fee\nCampos: Parametro principal=4.5 | Parametro secundario=1 | Parametro auxiliar=0\nEsperado: Calcula los ticks necesarios para cubrir comisiones ida y vuelta al mover a break even.", TextPosition.BottomLeft, Brushes.Black, new SimpleFont("Segoe UI", 11), Brushes.Black, Brushes.White, 96);
			double tv = Math.Max(1e-9, TickSize * Instrument.MasterInstrument.PointValue);
			double totalFee = ParamA * Math.Max(1.0, ParamB);
			int ticks = (int)Math.Ceiling(totalFee / (tv * Math.Max(1.0, ParamB)));
			string txt = string.Format(CultureInfo.InvariantCulture, "Comision ${0:0.00} | Break Even: +{1} ticks sobre entrada", totalFee, ticks);
			Draw.TextFixed(this, "RccBreakevenLine", txt, TextPosition.TopRight, Brushes.Black, new SimpleFont("Segoe UI", 12), Brushes.Black, Brushes.White, 96);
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
		private RccBreakevenLine[] cacheRccBreakevenLine;
		public RccBreakevenLine RccBreakevenLine(double paramA, double paramB, double paramC, bool mostrarGuia)
		{
			return RccBreakevenLine(Input, paramA, paramB, paramC, mostrarGuia);
		}

		public RccBreakevenLine RccBreakevenLine(ISeries<double> input, double paramA, double paramB, double paramC, bool mostrarGuia)
		{
			if (cacheRccBreakevenLine != null)
				for (int idx = 0; idx < cacheRccBreakevenLine.Length; idx++)
					if (cacheRccBreakevenLine[idx] != null && Math.Abs(cacheRccBreakevenLine[idx].ParamA - paramA) < 1e-9 && Math.Abs(cacheRccBreakevenLine[idx].ParamB - paramB) < 1e-9 && Math.Abs(cacheRccBreakevenLine[idx].ParamC - paramC) < 1e-9 && cacheRccBreakevenLine[idx].MostrarGuia == mostrarGuia && cacheRccBreakevenLine[idx].EqualsInput(input))
						return cacheRccBreakevenLine[idx];
			return CacheIndicator<RccBreakevenLine>(new RccBreakevenLine() { ParamA = paramA, ParamB = paramB, ParamC = paramC, MostrarGuia = mostrarGuia }, input, ref cacheRccBreakevenLine);
		}
	}
}

namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns
{
	public partial class MarketAnalyzerColumn : MarketAnalyzerColumnBase
	{
		public Indicators.RccBreakevenLine RccBreakevenLine(double paramA, double paramB, double paramC, bool mostrarGuia)
		{
			return indicator.RccBreakevenLine(Input, paramA, paramB, paramC, mostrarGuia);
		}

		public Indicators.RccBreakevenLine RccBreakevenLine(ISeries<double> input, double paramA, double paramB, double paramC, bool mostrarGuia)
		{
			return indicator.RccBreakevenLine(input, paramA, paramB, paramC, mostrarGuia);
		}
	}
}

namespace NinjaTrader.NinjaScript.Strategies
{
	public partial class Strategy : NinjaTrader.Gui.NinjaScript.StrategyRenderBase
	{
		public Indicators.RccBreakevenLine RccBreakevenLine(double paramA, double paramB, double paramC, bool mostrarGuia)
		{
			return indicator.RccBreakevenLine(Input, paramA, paramB, paramC, mostrarGuia);
		}

		public Indicators.RccBreakevenLine RccBreakevenLine(ISeries<double> input, double paramA, double paramB, double paramC, bool mostrarGuia)
		{
			return indicator.RccBreakevenLine(input, paramA, paramB, paramC, mostrarGuia);
		}
	}
}
#endregion

// RCC Ficha del Instrumento para NinjaTrader 8.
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
	public class RccTickValueHud : Indicator
	{
		protected override void OnStateChange()
		{
			if (State == State.SetDefaults)
			{
				Name = "RCC Ficha del Instrumento";
				Description = "Muestra TickSize, valor por tick, valor por punto y nombre del instrumento activo. No envia ordenes.";
				Calculate = Calculate.OnBarClose;
				IsOverlay = true;
				DisplayInDataBox = true;
				DrawOnPricePanel = true;
				PaintPriceMarkers = false;
				IsSuspendedWhileInactive = true;
				ParamA = 1;
				ParamB = 0;
				ParamC = 0;
				MostrarGuia = true;
			}
		}

		protected override void OnBarUpdate()
		{
			if (MostrarGuia)
				Draw.TextFixed(this, "RccTickValueHudGuia", "RCC Ficha del Instrumento\nCampos: Parametro principal=1 | Parametro secundario=0 | Parametro auxiliar=0\nEsperado: Muestra TickSize, valor por tick, valor por punto y nombre del instrumento activo.", TextPosition.BottomLeft, Brushes.Black, new SimpleFont("Segoe UI", 11), Brushes.Black, Brushes.White, 96);
			double pv = Instrument.MasterInstrument.PointValue;
			double tv = TickSize * pv;
			string txt = string.Format(CultureInfo.InvariantCulture, "{0} | Tick {1} (${2:0.00}) | Punto ${3:0.00}", Instrument.MasterInstrument.Name, TickSize, tv, pv);
			Draw.TextFixed(this, "RccTickValueHud", txt, TextPosition.TopRight, Brushes.Black, new SimpleFont("Segoe UI", 12), Brushes.Black, Brushes.White, 96);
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
		private RccTickValueHud[] cacheRccTickValueHud;
		public RccTickValueHud RccTickValueHud(double paramA, double paramB, double paramC, bool mostrarGuia)
		{
			return RccTickValueHud(Input, paramA, paramB, paramC, mostrarGuia);
		}

		public RccTickValueHud RccTickValueHud(ISeries<double> input, double paramA, double paramB, double paramC, bool mostrarGuia)
		{
			if (cacheRccTickValueHud != null)
				for (int idx = 0; idx < cacheRccTickValueHud.Length; idx++)
					if (cacheRccTickValueHud[idx] != null && Math.Abs(cacheRccTickValueHud[idx].ParamA - paramA) < 1e-9 && Math.Abs(cacheRccTickValueHud[idx].ParamB - paramB) < 1e-9 && Math.Abs(cacheRccTickValueHud[idx].ParamC - paramC) < 1e-9 && cacheRccTickValueHud[idx].MostrarGuia == mostrarGuia && cacheRccTickValueHud[idx].EqualsInput(input))
						return cacheRccTickValueHud[idx];
			return CacheIndicator<RccTickValueHud>(new RccTickValueHud() { ParamA = paramA, ParamB = paramB, ParamC = paramC, MostrarGuia = mostrarGuia }, input, ref cacheRccTickValueHud);
		}
	}
}

namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns
{
	public partial class MarketAnalyzerColumn : MarketAnalyzerColumnBase
	{
		public Indicators.RccTickValueHud RccTickValueHud(double paramA, double paramB, double paramC, bool mostrarGuia)
		{
			return indicator.RccTickValueHud(Input, paramA, paramB, paramC, mostrarGuia);
		}

		public Indicators.RccTickValueHud RccTickValueHud(ISeries<double> input, double paramA, double paramB, double paramC, bool mostrarGuia)
		{
			return indicator.RccTickValueHud(input, paramA, paramB, paramC, mostrarGuia);
		}
	}
}

namespace NinjaTrader.NinjaScript.Strategies
{
	public partial class Strategy : NinjaTrader.Gui.NinjaScript.StrategyRenderBase
	{
		public Indicators.RccTickValueHud RccTickValueHud(double paramA, double paramB, double paramC, bool mostrarGuia)
		{
			return indicator.RccTickValueHud(Input, paramA, paramB, paramC, mostrarGuia);
		}

		public Indicators.RccTickValueHud RccTickValueHud(ISeries<double> input, double paramA, double paramB, double paramC, bool mostrarGuia)
		{
			return indicator.RccTickValueHud(input, paramA, paramB, paramC, mostrarGuia);
		}
	}
}
#endregion

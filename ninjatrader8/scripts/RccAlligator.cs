// RCC Alligator Williams para NinjaTrader 8.
// Categoria: Tendencia | Generado y validado con esquema tipado Serde (serde-rs/serde).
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
	public class RccAlligator : Indicator
	{
		private Series<double> jawS;
		private Series<double> teethS;
		private Series<double> lipsS;

		protected override void OnStateChange()
		{
			if (State == State.SetDefaults)
			{
				Name = "RCC Alligator Williams";
				Description = "Mandíbula (13), Dientes (8) y Labios (5) suavizados para detectar despertar de tendencia. No envia ordenes.";
				Calculate = Calculate.OnBarClose;
				IsOverlay = true;
				DisplayInDataBox = true;
				DrawOnPricePanel = true;
				PaintPriceMarkers = false;
				IsSuspendedWhileInactive = true;
				JawPeriod = 13;
				TeethPeriod = 8;
				LipsPeriod = 5;
				AddPlot(Brushes.RoyalBlue, "Jaw");
				AddPlot(Brushes.Crimson, "Teeth");
				AddPlot(Brushes.ForestGreen, "Lips");
				MostrarGuia = true;
			}
			else if (State == State.DataLoaded)
			{
				jawS = new Series<double>(this);
				teethS = new Series<double>(this);
				lipsS = new Series<double>(this);
			}
		}

		protected override void OnBarUpdate()
		{
			if (MostrarGuia)
				Draw.TextFixed(this, "RccAlligatorGuia", "RCC Alligator Williams\nCampos: Jaw=13 | Teeth=8 | Lips=5\nEsperado: Mandíbula (13), Dientes (8) y Labios (5) suavizados para detectar despertar de tendencia.", TextPosition.BottomLeft, Brushes.Black, new SimpleFont("Segoe UI", 11), Brushes.Black, Brushes.White, 96);
			double mp = (High[0] + Low[0]) * 0.5;
			if (CurrentBar == 0) { jawS[0] = mp; teethS[0] = mp; lipsS[0] = mp; }
			else
			{
				jawS[0] = (jawS[1] * (JawPeriod - 1) + mp) / JawPeriod;
				teethS[0] = (teethS[1] * (TeethPeriod - 1) + mp) / TeethPeriod;
				lipsS[0] = (lipsS[1] * (LipsPeriod - 1) + mp) / LipsPeriod;
			}
			Values[0][0] = jawS[0];
			Values[1][0] = teethS[0];
			Values[2][0] = lipsS[0];
		}

		[NinjaScriptProperty]
		[Range(5, int.MaxValue)]
		[Display(Name = "Jaw", Order = 1, GroupName = "Parametros")]
		public int JawPeriod { get; set; }
		[NinjaScriptProperty]
		[Range(3, int.MaxValue)]
		[Display(Name = "Teeth", Order = 2, GroupName = "Parametros")]
		public int TeethPeriod { get; set; }
		[NinjaScriptProperty]
		[Range(2, int.MaxValue)]
		[Display(Name = "Lips", Order = 3, GroupName = "Parametros")]
		public int LipsPeriod { get; set; }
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
		private RccAlligator[] cacheRccAlligator;
		public RccAlligator RccAlligator(int jawPeriod, int teethPeriod, int lipsPeriod, bool mostrarGuia)
		{
			return RccAlligator(Input, jawPeriod, teethPeriod, lipsPeriod, mostrarGuia);
		}

		public RccAlligator RccAlligator(ISeries<double> input, int jawPeriod, int teethPeriod, int lipsPeriod, bool mostrarGuia)
		{
			if (cacheRccAlligator != null)
				for (int idx = 0; idx < cacheRccAlligator.Length; idx++)
					if (cacheRccAlligator[idx] != null && cacheRccAlligator[idx].JawPeriod == jawPeriod && cacheRccAlligator[idx].TeethPeriod == teethPeriod && cacheRccAlligator[idx].LipsPeriod == lipsPeriod && cacheRccAlligator[idx].MostrarGuia == mostrarGuia && cacheRccAlligator[idx].EqualsInput(input))
						return cacheRccAlligator[idx];
			return CacheIndicator<RccAlligator>(new RccAlligator() { JawPeriod = jawPeriod, TeethPeriod = teethPeriod, LipsPeriod = lipsPeriod, MostrarGuia = mostrarGuia }, input, ref cacheRccAlligator);
		}
	}
}

namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns
{
	public partial class MarketAnalyzerColumn : MarketAnalyzerColumnBase
	{
		public Indicators.RccAlligator RccAlligator(int jawPeriod, int teethPeriod, int lipsPeriod, bool mostrarGuia)
		{
			return indicator.RccAlligator(Input, jawPeriod, teethPeriod, lipsPeriod, mostrarGuia);
		}

		public Indicators.RccAlligator RccAlligator(ISeries<double> input, int jawPeriod, int teethPeriod, int lipsPeriod, bool mostrarGuia)
		{
			return indicator.RccAlligator(input, jawPeriod, teethPeriod, lipsPeriod, mostrarGuia);
		}
	}
}

namespace NinjaTrader.NinjaScript.Strategies
{
	public partial class Strategy : NinjaTrader.Gui.NinjaScript.StrategyRenderBase
	{
		public Indicators.RccAlligator RccAlligator(int jawPeriod, int teethPeriod, int lipsPeriod, bool mostrarGuia)
		{
			return indicator.RccAlligator(Input, jawPeriod, teethPeriod, lipsPeriod, mostrarGuia);
		}

		public Indicators.RccAlligator RccAlligator(ISeries<double> input, int jawPeriod, int teethPeriod, int lipsPeriod, bool mostrarGuia)
		{
			return indicator.RccAlligator(input, jawPeriod, teethPeriod, lipsPeriod, mostrarGuia);
		}
	}
}
#endregion

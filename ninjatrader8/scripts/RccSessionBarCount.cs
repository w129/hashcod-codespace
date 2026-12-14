// RCC Contador Barras Sesión para NinjaTrader 8.
// Categoria: Sesiones | Generado y validado con esquema tipado Serde (serde-rs/serde).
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
	public class RccSessionBarCount : Indicator
	{
		private int count;

		protected override void OnStateChange()
		{
			if (State == State.SetDefaults)
			{
				Name = "RCC Contador Barras Sesión";
				Description = "Grafica el número de barra dentro de la sesión actual para sincronizar ciclos. No envia ordenes.";
				Calculate = Calculate.OnBarClose;
				IsOverlay = false;
				DisplayInDataBox = true;
				DrawOnPricePanel = true;
				PaintPriceMarkers = false;
				IsSuspendedWhileInactive = true;
				AddPlot(Brushes.RoyalBlue, "SessionBar");
				MostrarGuia = true;
			}
		}

		protected override void OnBarUpdate()
		{
			if (MostrarGuia)
				Draw.TextFixed(this, "RccSessionBarCountGuia", "RCC Contador Barras Sesión\nCampos: Sin parametros obligatorios (MostrarGuia=true)\nEsperado: Grafica el número de barra dentro de la sesión actual para sincronizar ciclos.", TextPosition.BottomLeft, Brushes.Black, new SimpleFont("Segoe UI", 11), Brushes.Black, Brushes.White, 96);
			if (Bars.IsFirstBarOfSession || CurrentBar == 0) count = 1;
			else count++;
			Values[0][0] = count;
		}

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
		private RccSessionBarCount[] cacheRccSessionBarCount;
		public RccSessionBarCount RccSessionBarCount(bool mostrarGuia)
		{
			return RccSessionBarCount(Input, mostrarGuia);
		}

		public RccSessionBarCount RccSessionBarCount(ISeries<double> input, bool mostrarGuia)
		{
			if (cacheRccSessionBarCount != null)
				for (int idx = 0; idx < cacheRccSessionBarCount.Length; idx++)
					if (cacheRccSessionBarCount[idx] != null && cacheRccSessionBarCount[idx].MostrarGuia == mostrarGuia && cacheRccSessionBarCount[idx].EqualsInput(input))
						return cacheRccSessionBarCount[idx];
			return CacheIndicator<RccSessionBarCount>(new RccSessionBarCount() { MostrarGuia = mostrarGuia }, input, ref cacheRccSessionBarCount);
		}
	}
}

namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns
{
	public partial class MarketAnalyzerColumn : MarketAnalyzerColumnBase
	{
		public Indicators.RccSessionBarCount RccSessionBarCount(bool mostrarGuia)
		{
			return indicator.RccSessionBarCount(Input, mostrarGuia);
		}

		public Indicators.RccSessionBarCount RccSessionBarCount(ISeries<double> input, bool mostrarGuia)
		{
			return indicator.RccSessionBarCount(input, mostrarGuia);
		}
	}
}

namespace NinjaTrader.NinjaScript.Strategies
{
	public partial class Strategy : NinjaTrader.Gui.NinjaScript.StrategyRenderBase
	{
		public Indicators.RccSessionBarCount RccSessionBarCount(bool mostrarGuia)
		{
			return indicator.RccSessionBarCount(Input, mostrarGuia);
		}

		public Indicators.RccSessionBarCount RccSessionBarCount(ISeries<double> input, bool mostrarGuia)
		{
			return indicator.RccSessionBarCount(input, mostrarGuia);
		}
	}
}
#endregion

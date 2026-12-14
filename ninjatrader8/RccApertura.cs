// RCC Apertura para NinjaTrader 8.
// Copia este archivo en Documentos\NinjaTrader 8\bin\Custom\Indicators\
// y compila con F5. En el gráfico: Indicators → RCC Apertura.
// Dibuja la apertura de la sesión. No envía órdenes.
#region Using declarations
using System;
using System.ComponentModel.DataAnnotations;
using System.Windows.Media;
using NinjaTrader.Data;
using NinjaTrader.Gui.Tools;
using NinjaTrader.NinjaScript;
using NinjaTrader.NinjaScript.DrawingTools;
#endregion

namespace NinjaTrader.NinjaScript.Indicators
{
	public class RccApertura : Indicator
	{
		private double sessionOpen;

		protected override void OnStateChange()
		{
			if (State == State.SetDefaults)
			{
				Name = "RCC Apertura";
				Description = "Precio de apertura de la sesión en curso. No envía órdenes.";
				Calculate = Calculate.OnBarClose;
				IsOverlay = true;
				DisplayInDataBox = false;
				PaintPriceMarkers = false;
				IsSuspendedWhileInactive = true;
				MostrarGuia = true;
			}
		}

		protected override void OnBarUpdate()
		{
			if (Bars.IsFirstBarOfSession || sessionOpen <= 0)
				sessionOpen = Open[0];
			if (sessionOpen > 0)
				Draw.HorizontalLine(this, "RccOpen", sessionOpen, Brushes.DeepSkyBlue);
			if (MostrarGuia)
			{
				string guia = "RCC Apertura\nCampos: MostrarGuia=true (sin otros parametros)\nEsperado: linea celeste horizontal en el precio de apertura de la sesion";
				Draw.TextFixed(this, "RccAperturaGuia", guia, TextPosition.BottomLeft, Brushes.Black, new SimpleFont("Segoe UI", 11), Brushes.Black, Brushes.White, 96);
			}
		}

		[NinjaScriptProperty]
		[Display(Name = "Mostrar guia en grafico", GroupName = "Visual", Order = 1)]
		public bool MostrarGuia { get; set; }
	}
}

#region NinjaScript generated code. Neither change nor remove.
namespace NinjaTrader.NinjaScript.Indicators
{
	public partial class Indicator : NinjaTrader.Gui.NinjaScript.IndicatorRenderBase
	{
		private RccApertura[] cacheRccApertura;
		public RccApertura RccApertura(bool mostrarGuia)
		{
			return RccApertura(Input, mostrarGuia);
		}

		public RccApertura RccApertura(ISeries<double> input, bool mostrarGuia)
		{
			if (cacheRccApertura != null)
				for (int idx = 0; idx < cacheRccApertura.Length; idx++)
					if (cacheRccApertura[idx] != null && cacheRccApertura[idx].MostrarGuia == mostrarGuia && cacheRccApertura[idx].EqualsInput(input))
						return cacheRccApertura[idx];
			return CacheIndicator<RccApertura>(new RccApertura() { MostrarGuia = mostrarGuia }, input, ref cacheRccApertura);
		}
	}
}

namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns
{
	public partial class MarketAnalyzerColumn : MarketAnalyzerColumnBase
	{
		public Indicators.RccApertura RccApertura(bool mostrarGuia)
		{
			return indicator.RccApertura(Input, mostrarGuia);
		}

		public Indicators.RccApertura RccApertura(ISeries<double> input, bool mostrarGuia)
		{
			return indicator.RccApertura(input, mostrarGuia);
		}
	}
}

namespace NinjaTrader.NinjaScript.Strategies
{
	public partial class Strategy : NinjaTrader.Gui.NinjaScript.StrategyRenderBase
	{
		public Indicators.RccApertura RccApertura(bool mostrarGuia)
		{
			return indicator.RccApertura(Input, mostrarGuia);
		}

		public Indicators.RccApertura RccApertura(ISeries<double> input, bool mostrarGuia)
		{
			return indicator.RccApertura(input, mostrarGuia);
		}
	}
}
#endregion

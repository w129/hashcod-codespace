// RCC Contratos para NinjaTrader 8.
// Copia este archivo en Documentos\NinjaTrader 8\bin\Custom\Indicators\
// y compila con F5. En el gráfico: Indicators → RCC Contratos.
// Escribe la cantidad en el gráfico. No envía órdenes.
#region Using declarations
using System;
using System.ComponentModel.DataAnnotations;
using System.Globalization;
using System.Windows.Media;
using NinjaTrader.Data;
using NinjaTrader.Gui.Tools;
using NinjaTrader.NinjaScript;
using NinjaTrader.NinjaScript.DrawingTools;
#endregion

namespace NinjaTrader.NinjaScript.Indicators
{
	public class RccContratos : Indicator
	{
		protected override void OnStateChange()
		{
			if (State == State.SetDefaults)
			{
				Name = "RCC Contratos";
				Description = "Contratos que caben en el riesgo. No envía órdenes.";
				Calculate = Calculate.OnBarClose;
				IsOverlay = true;
				DisplayInDataBox = false;
				PaintPriceMarkers = false;
				IsSuspendedWhileInactive = true;
				Saldo = 50000;
				RiesgoPorcentaje = 0.50;
				StopPuntos = 20;
				MaximoPorOrden = 5;
			}
		}

		protected override void OnBarUpdate()
		{
			if (CurrentBar < 0) return;
			double point = Instrument.MasterInstrument.PointValue;
			string text;
			if (!(point > 0) || StopPuntos < 1 || !(RiesgoPorcentaje > 0) || !(Saldo > 0))
				text = "Define saldo, riesgo y stop.";
			else
			{
				double money = Saldo * RiesgoPorcentaje / 100.0;
				double per = StopPuntos * point;
				int qty = (int)Math.Floor(money / per);
				if (qty < 1)
					text = "Ni 1 contrato cabe. Cada uno arriesga $" + per.ToString("0.00", CultureInfo.InvariantCulture) + ".";
				else
				{
					if (MaximoPorOrden > 0 && qty > MaximoPorOrden) qty = MaximoPorOrden;
					text = qty + " contratos · riesgo $" + (qty * per).ToString("0.00", CultureInfo.InvariantCulture);
				}
			}
			string card = "RCC Contratos  |  " + text
				+ "\nCampos: Saldo=" + Saldo.ToString("0", CultureInfo.InvariantCulture)
				+ " | Riesgo%=" + RiesgoPorcentaje.ToString("0.##", CultureInfo.InvariantCulture)
				+ " | Stop=" + StopPuntos.ToString(CultureInfo.InvariantCulture) + " pts | Max=" + MaximoPorOrden.ToString(CultureInfo.InvariantCulture)
				+ "\nEsperado: cantidad maxima de contratos y riesgo real en USD segun el valor del punto";
			Draw.TextFixed(this, "RccQty", card, TextPosition.TopRight, Brushes.Black, new SimpleFont("Segoe UI", 12), Brushes.Black, Brushes.White, 96);
		}

		[NinjaScriptProperty]
		[Display(Name = "Saldo", GroupName = "Riesgo", Order = 1)]
		public double Saldo { get; set; }

		[NinjaScriptProperty]
		[Display(Name = "Riesgo %", GroupName = "Riesgo", Order = 2)]
		public double RiesgoPorcentaje { get; set; }

		[NinjaScriptProperty]
		[Range(1, int.MaxValue)]
		[Display(Name = "Stop (puntos)", GroupName = "Riesgo", Order = 3)]
		public int StopPuntos { get; set; }

		[NinjaScriptProperty]
		[Range(0, int.MaxValue)]
		[Display(Name = "Máximo por orden", GroupName = "Riesgo", Order = 4)]
		public int MaximoPorOrden { get; set; }
	}
}

#region NinjaScript generated code. Neither change nor remove.
namespace NinjaTrader.NinjaScript.Indicators
{
	public partial class Indicator : NinjaTrader.Gui.NinjaScript.IndicatorRenderBase
	{
		private RccContratos[] cacheRccContratos;
		public RccContratos RccContratos(double saldo, double riesgoPorcentaje, int stopPuntos, int maximoPorOrden)
		{
			return RccContratos(Input, saldo, riesgoPorcentaje, stopPuntos, maximoPorOrden);
		}

		public RccContratos RccContratos(ISeries<double> input, double saldo, double riesgoPorcentaje, int stopPuntos, int maximoPorOrden)
		{
			if (cacheRccContratos != null)
				for (int idx = 0; idx < cacheRccContratos.Length; idx++)
					if (cacheRccContratos[idx] != null && cacheRccContratos[idx].Saldo == saldo && cacheRccContratos[idx].RiesgoPorcentaje == riesgoPorcentaje && cacheRccContratos[idx].StopPuntos == stopPuntos && cacheRccContratos[idx].MaximoPorOrden == maximoPorOrden && cacheRccContratos[idx].EqualsInput(input))
						return cacheRccContratos[idx];
			return CacheIndicator<RccContratos>(new RccContratos(){ Saldo = saldo, RiesgoPorcentaje = riesgoPorcentaje, StopPuntos = stopPuntos, MaximoPorOrden = maximoPorOrden }, input, ref cacheRccContratos);
		}
	}
}

namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns
{
	public partial class MarketAnalyzerColumn : MarketAnalyzerColumnBase
	{
		public Indicators.RccContratos RccContratos(double saldo, double riesgoPorcentaje, int stopPuntos, int maximoPorOrden)
		{
			return indicator.RccContratos(Input, saldo, riesgoPorcentaje, stopPuntos, maximoPorOrden);
		}

		public Indicators.RccContratos RccContratos(ISeries<double> input, double saldo, double riesgoPorcentaje, int stopPuntos, int maximoPorOrden)
		{
			return indicator.RccContratos(input, saldo, riesgoPorcentaje, stopPuntos, maximoPorOrden);
		}
	}
}

namespace NinjaTrader.NinjaScript.Strategies
{
	public partial class Strategy : NinjaTrader.Gui.NinjaScript.StrategyRenderBase
	{
		public Indicators.RccContratos RccContratos(double saldo, double riesgoPorcentaje, int stopPuntos, int maximoPorOrden)
		{
			return indicator.RccContratos(Input, saldo, riesgoPorcentaje, stopPuntos, maximoPorOrden);
		}

		public Indicators.RccContratos RccContratos(ISeries<double> input, double saldo, double riesgoPorcentaje, int stopPuntos, int maximoPorOrden)
		{
			return indicator.RccContratos(input, saldo, riesgoPorcentaje, stopPuntos, maximoPorOrden);
		}
	}
}
#endregion

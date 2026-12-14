// RCC Colchón Trailing Dinámico para NinjaTrader 8.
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
	public class RccTrailingBuffer : Indicator
	{
		protected override void OnStateChange()
		{
			if (State == State.SetDefaults)
			{
				Name = "RCC Colchón Trailing Dinámico";
				Description = "Sugiere distancia de trailing stop en puntos y ticks adaptada al ATR de 14 barras. No envia ordenes.";
				Calculate = Calculate.OnBarClose;
				IsOverlay = true;
				DisplayInDataBox = true;
				DrawOnPricePanel = true;
				PaintPriceMarkers = false;
				IsSuspendedWhileInactive = true;
				ParamA = 14;
				ParamB = 1.2;
				ParamC = 0;
				MostrarGuia = true;
			}
		}

		protected override void OnBarUpdate()
		{
			if (MostrarGuia)
				Draw.TextFixed(this, "RccTrailingBufferGuia", "RCC Colchón Trailing Dinámico\nCampos: Parametro principal=14 | Parametro secundario=1.2 | Parametro auxiliar=0\nEsperado: Sugiere distancia de trailing stop en puntos y ticks adaptada al ATR de 14 barras.", TextPosition.BottomLeft, Brushes.Black, new SimpleFont("Segoe UI", 11), Brushes.Black, Brushes.White, 96);
			if (CurrentBar < (int)Math.Max(2, ParamA)) return;
			double dist = ATR((int)Math.Max(2, ParamA))[0] * Math.Max(0.25, ParamB);
			double ticks = dist / Math.Max(1e-9, TickSize);
			string txt = string.Format(CultureInfo.InvariantCulture, "Trailing sugerido: {0:0.00} pts ({1:0} ticks)", dist, ticks);
			Draw.TextFixed(this, "RccTrailingBuffer", txt, TextPosition.TopRight, Brushes.Black, new SimpleFont("Segoe UI", 12), Brushes.Black, Brushes.White, 96);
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
		private RccTrailingBuffer[] cacheRccTrailingBuffer;
		public RccTrailingBuffer RccTrailingBuffer(double paramA, double paramB, double paramC, bool mostrarGuia)
		{
			return RccTrailingBuffer(Input, paramA, paramB, paramC, mostrarGuia);
		}

		public RccTrailingBuffer RccTrailingBuffer(ISeries<double> input, double paramA, double paramB, double paramC, bool mostrarGuia)
		{
			if (cacheRccTrailingBuffer != null)
				for (int idx = 0; idx < cacheRccTrailingBuffer.Length; idx++)
					if (cacheRccTrailingBuffer[idx] != null && Math.Abs(cacheRccTrailingBuffer[idx].ParamA - paramA) < 1e-9 && Math.Abs(cacheRccTrailingBuffer[idx].ParamB - paramB) < 1e-9 && Math.Abs(cacheRccTrailingBuffer[idx].ParamC - paramC) < 1e-9 && cacheRccTrailingBuffer[idx].MostrarGuia == mostrarGuia && cacheRccTrailingBuffer[idx].EqualsInput(input))
						return cacheRccTrailingBuffer[idx];
			return CacheIndicator<RccTrailingBuffer>(new RccTrailingBuffer() { ParamA = paramA, ParamB = paramB, ParamC = paramC, MostrarGuia = mostrarGuia }, input, ref cacheRccTrailingBuffer);
		}
	}
}

namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns
{
	public partial class MarketAnalyzerColumn : MarketAnalyzerColumnBase
	{
		public Indicators.RccTrailingBuffer RccTrailingBuffer(double paramA, double paramB, double paramC, bool mostrarGuia)
		{
			return indicator.RccTrailingBuffer(Input, paramA, paramB, paramC, mostrarGuia);
		}

		public Indicators.RccTrailingBuffer RccTrailingBuffer(ISeries<double> input, double paramA, double paramB, double paramC, bool mostrarGuia)
		{
			return indicator.RccTrailingBuffer(input, paramA, paramB, paramC, mostrarGuia);
		}
	}
}

namespace NinjaTrader.NinjaScript.Strategies
{
	public partial class Strategy : NinjaTrader.Gui.NinjaScript.StrategyRenderBase
	{
		public Indicators.RccTrailingBuffer RccTrailingBuffer(double paramA, double paramB, double paramC, bool mostrarGuia)
		{
			return indicator.RccTrailingBuffer(Input, paramA, paramB, paramC, mostrarGuia);
		}

		public Indicators.RccTrailingBuffer RccTrailingBuffer(ISeries<double> input, double paramA, double paramB, double paramC, bool mostrarGuia)
		{
			return indicator.RccTrailingBuffer(input, paramA, paramB, paramC, mostrarGuia);
		}
	}
}
#endregion

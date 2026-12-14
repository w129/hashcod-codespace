// RCC Parabolic SAR para NinjaTrader 8.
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
	public class RccParabolicSarPro : Indicator
	{
		protected override void OnStateChange()
		{
			if (State == State.SetDefaults)
			{
				Name = "RCC Parabolic SAR";
				Description = "Parabolic SAR de seguimiento con puntos sobre o bajo el precio para gestionar trailing. No envia ordenes.";
				Calculate = Calculate.OnBarClose;
				IsOverlay = true;
				DisplayInDataBox = true;
				DrawOnPricePanel = true;
				PaintPriceMarkers = false;
				IsSuspendedWhileInactive = true;
				Accel = 0.02;
				AccelMax = 0.2;
				AccelStep = 0.02;
				AddPlot(new Stroke(Brushes.DarkOrange, 2), PlotStyle.Dot, "PSAR");
				MostrarGuia = true;
			}
		}

		protected override void OnBarUpdate()
		{
			if (MostrarGuia)
				Draw.TextFixed(this, "RccParabolicSarProGuia", "RCC Parabolic SAR\nCampos: Aceleracion=0.02 | Aceleracion maxima=0.2 | Paso=0.02\nEsperado: Parabolic SAR de seguimiento con puntos sobre o bajo el precio para gestionar trailing.", TextPosition.BottomLeft, Brushes.Black, new SimpleFont("Segoe UI", 11), Brushes.Black, Brushes.White, 96);
			if (CurrentBar < 5) return;
			double psar = ParabolicSAR(Accel, AccelMax, AccelStep)[0];
			Values[0][0] = psar;
			PlotBrushes[0][0] = psar < Close[0] ? Brushes.ForestGreen : Brushes.Crimson;
		}

		[NinjaScriptProperty]
		[Range(0.005, double.MaxValue)]
		[Display(Name = "Aceleracion", Order = 1, GroupName = "Parametros")]
		public double Accel { get; set; }
		[NinjaScriptProperty]
		[Range(0.05, double.MaxValue)]
		[Display(Name = "Aceleracion maxima", Order = 2, GroupName = "Parametros")]
		public double AccelMax { get; set; }
		[NinjaScriptProperty]
		[Range(0.005, double.MaxValue)]
		[Display(Name = "Paso", Order = 3, GroupName = "Parametros")]
		public double AccelStep { get; set; }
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
		private RccParabolicSarPro[] cacheRccParabolicSarPro;
		public RccParabolicSarPro RccParabolicSarPro(double accel, double accelMax, double accelStep, bool mostrarGuia)
		{
			return RccParabolicSarPro(Input, accel, accelMax, accelStep, mostrarGuia);
		}

		public RccParabolicSarPro RccParabolicSarPro(ISeries<double> input, double accel, double accelMax, double accelStep, bool mostrarGuia)
		{
			if (cacheRccParabolicSarPro != null)
				for (int idx = 0; idx < cacheRccParabolicSarPro.Length; idx++)
					if (cacheRccParabolicSarPro[idx] != null && Math.Abs(cacheRccParabolicSarPro[idx].Accel - accel) < 1e-9 && Math.Abs(cacheRccParabolicSarPro[idx].AccelMax - accelMax) < 1e-9 && Math.Abs(cacheRccParabolicSarPro[idx].AccelStep - accelStep) < 1e-9 && cacheRccParabolicSarPro[idx].MostrarGuia == mostrarGuia && cacheRccParabolicSarPro[idx].EqualsInput(input))
						return cacheRccParabolicSarPro[idx];
			return CacheIndicator<RccParabolicSarPro>(new RccParabolicSarPro() { Accel = accel, AccelMax = accelMax, AccelStep = accelStep, MostrarGuia = mostrarGuia }, input, ref cacheRccParabolicSarPro);
		}
	}
}

namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns
{
	public partial class MarketAnalyzerColumn : MarketAnalyzerColumnBase
	{
		public Indicators.RccParabolicSarPro RccParabolicSarPro(double accel, double accelMax, double accelStep, bool mostrarGuia)
		{
			return indicator.RccParabolicSarPro(Input, accel, accelMax, accelStep, mostrarGuia);
		}

		public Indicators.RccParabolicSarPro RccParabolicSarPro(ISeries<double> input, double accel, double accelMax, double accelStep, bool mostrarGuia)
		{
			return indicator.RccParabolicSarPro(input, accel, accelMax, accelStep, mostrarGuia);
		}
	}
}

namespace NinjaTrader.NinjaScript.Strategies
{
	public partial class Strategy : NinjaTrader.Gui.NinjaScript.StrategyRenderBase
	{
		public Indicators.RccParabolicSarPro RccParabolicSarPro(double accel, double accelMax, double accelStep, bool mostrarGuia)
		{
			return indicator.RccParabolicSarPro(Input, accel, accelMax, accelStep, mostrarGuia);
		}

		public Indicators.RccParabolicSarPro RccParabolicSarPro(ISeries<double> input, double accel, double accelMax, double accelStep, bool mostrarGuia)
		{
			return indicator.RccParabolicSarPro(input, accel, accelMax, accelStep, mostrarGuia);
		}
	}
}
#endregion

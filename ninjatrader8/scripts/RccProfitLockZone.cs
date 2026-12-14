// RCC Zona Bloqueo Beneficio para NinjaTrader 8.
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
	public class RccProfitLockZone : Indicator
	{
		protected override void OnStateChange()
		{
			if (State == State.SetDefaults)
			{
				Name = "RCC Zona Bloqueo Beneficio";
				Description = "Calcula el piso de protección de ganancias diarias para asegurar tu objetivo de sesión. No envia ordenes.";
				Calculate = Calculate.OnBarClose;
				IsOverlay = true;
				DisplayInDataBox = true;
				DrawOnPricePanel = true;
				PaintPriceMarkers = false;
				IsSuspendedWhileInactive = true;
				ParamA = 1000;
				ParamB = 60;
				ParamC = 0;
				MostrarGuia = true;
			}
		}

		protected override void OnBarUpdate()
		{
			if (MostrarGuia)
				Draw.TextFixed(this, "RccProfitLockZoneGuia", "RCC Zona Bloqueo Beneficio\nCampos: Parametro principal=1000 | Parametro secundario=60 | Parametro auxiliar=0\nEsperado: Calcula el piso de protección de ganancias diarias para asegurar tu objetivo de sesión.", TextPosition.BottomLeft, Brushes.Black, new SimpleFont("Segoe UI", 11), Brushes.Black, Brushes.White, 96);
			double lockUsd = ParamA * (Math.Min(95.0, Math.Max(10.0, ParamB)) / 100.0);
			string txt = string.Format(CultureInfo.InvariantCulture, "Meta dia ${0:0} | Piso protegido ${1:0} ({2:0}%)", ParamA, lockUsd, ParamB);
			Draw.TextFixed(this, "RccProfitLockZone", txt, TextPosition.TopRight, Brushes.Black, new SimpleFont("Segoe UI", 12), Brushes.Black, Brushes.White, 96);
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
		private RccProfitLockZone[] cacheRccProfitLockZone;
		public RccProfitLockZone RccProfitLockZone(double paramA, double paramB, double paramC, bool mostrarGuia)
		{
			return RccProfitLockZone(Input, paramA, paramB, paramC, mostrarGuia);
		}

		public RccProfitLockZone RccProfitLockZone(ISeries<double> input, double paramA, double paramB, double paramC, bool mostrarGuia)
		{
			if (cacheRccProfitLockZone != null)
				for (int idx = 0; idx < cacheRccProfitLockZone.Length; idx++)
					if (cacheRccProfitLockZone[idx] != null && Math.Abs(cacheRccProfitLockZone[idx].ParamA - paramA) < 1e-9 && Math.Abs(cacheRccProfitLockZone[idx].ParamB - paramB) < 1e-9 && Math.Abs(cacheRccProfitLockZone[idx].ParamC - paramC) < 1e-9 && cacheRccProfitLockZone[idx].MostrarGuia == mostrarGuia && cacheRccProfitLockZone[idx].EqualsInput(input))
						return cacheRccProfitLockZone[idx];
			return CacheIndicator<RccProfitLockZone>(new RccProfitLockZone() { ParamA = paramA, ParamB = paramB, ParamC = paramC, MostrarGuia = mostrarGuia }, input, ref cacheRccProfitLockZone);
		}
	}
}

namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns
{
	public partial class MarketAnalyzerColumn : MarketAnalyzerColumnBase
	{
		public Indicators.RccProfitLockZone RccProfitLockZone(double paramA, double paramB, double paramC, bool mostrarGuia)
		{
			return indicator.RccProfitLockZone(Input, paramA, paramB, paramC, mostrarGuia);
		}

		public Indicators.RccProfitLockZone RccProfitLockZone(ISeries<double> input, double paramA, double paramB, double paramC, bool mostrarGuia)
		{
			return indicator.RccProfitLockZone(input, paramA, paramB, paramC, mostrarGuia);
		}
	}
}

namespace NinjaTrader.NinjaScript.Strategies
{
	public partial class Strategy : NinjaTrader.Gui.NinjaScript.StrategyRenderBase
	{
		public Indicators.RccProfitLockZone RccProfitLockZone(double paramA, double paramB, double paramC, bool mostrarGuia)
		{
			return indicator.RccProfitLockZone(Input, paramA, paramB, paramC, mostrarGuia);
		}

		public Indicators.RccProfitLockZone RccProfitLockZone(ISeries<double> input, double paramA, double paramB, double paramC, bool mostrarGuia)
		{
			return indicator.RccProfitLockZone(input, paramA, paramB, paramC, mostrarGuia);
		}
	}
}
#endregion

// RCC Quiebre Estructura (BOS) para NinjaTrader 8.
// Categoria: Estructura | Generado y validado con esquema tipado Serde (serde-rs/serde).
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
	public class RccBosStructure : Indicator
	{
		private double lastSwingH;
		private double lastSwingL;

		protected override void OnStateChange()
		{
			if (State == State.SetDefaults)
			{
				Name = "RCC Quiebre Estructura (BOS)";
				Description = "Señala rupturas alcistas o bajistas por encima/debajo del último swing confirmado. No envia ordenes.";
				Calculate = Calculate.OnBarClose;
				IsOverlay = true;
				DisplayInDataBox = true;
				DrawOnPricePanel = true;
				PaintPriceMarkers = false;
				IsSuspendedWhileInactive = true;
				Strength = 5;
				AddPlot(Brushes.Crimson, "NivelH");
				AddPlot(Brushes.ForestGreen, "NivelL");
				MostrarGuia = true;
			}
		}

		protected override void OnBarUpdate()
		{
			if (MostrarGuia)
				Draw.TextFixed(this, "RccBosStructureGuia", "RCC Quiebre Estructura (BOS)\nCampos: Fuerza fractal=5\nEsperado: Señala rupturas alcistas o bajistas por encima/debajo del último swing confirmado.", TextPosition.BottomLeft, Brushes.Black, new SimpleFont("Segoe UI", 11), Brushes.Black, Brushes.White, 96);
			if (CurrentBar < Strength * 2 + 1) return;
			bool isH = true, isL = true;
			double pivotH = High[Strength], pivotL = Low[Strength];
			for (int i = 0; i <= Strength * 2; i++)
			{
				if (i == Strength) continue;
				if (High[i] >= pivotH) isH = false;
				if (Low[i] <= pivotL) isL = false;
			}
			if (isH) lastSwingH = pivotH;
			if (isL) lastSwingL = pivotL;
			if (lastSwingH > 0)
			{
				Values[0][0] = lastSwingH;
				if (Close[1] <= lastSwingH && Close[0] > lastSwingH)
					Draw.ArrowUp(this, "BOSU" + CurrentBar, false, 0, Low[0] - TickSize * 4, Brushes.ForestGreen);
			}
			if (lastSwingL > 0)
			{
				Values[1][0] = lastSwingL;
				if (Close[1] >= lastSwingL && Close[0] < lastSwingL)
					Draw.ArrowDown(this, "BOSD" + CurrentBar, false, 0, High[0] + TickSize * 4, Brushes.Crimson);
			}
		}

		[NinjaScriptProperty]
		[Range(2, int.MaxValue)]
		[Display(Name = "Fuerza fractal", Order = 1, GroupName = "Parametros")]
		public int Strength { get; set; }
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
		private RccBosStructure[] cacheRccBosStructure;
		public RccBosStructure RccBosStructure(int strength, bool mostrarGuia)
		{
			return RccBosStructure(Input, strength, mostrarGuia);
		}

		public RccBosStructure RccBosStructure(ISeries<double> input, int strength, bool mostrarGuia)
		{
			if (cacheRccBosStructure != null)
				for (int idx = 0; idx < cacheRccBosStructure.Length; idx++)
					if (cacheRccBosStructure[idx] != null && cacheRccBosStructure[idx].Strength == strength && cacheRccBosStructure[idx].MostrarGuia == mostrarGuia && cacheRccBosStructure[idx].EqualsInput(input))
						return cacheRccBosStructure[idx];
			return CacheIndicator<RccBosStructure>(new RccBosStructure() { Strength = strength, MostrarGuia = mostrarGuia }, input, ref cacheRccBosStructure);
		}
	}
}

namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns
{
	public partial class MarketAnalyzerColumn : MarketAnalyzerColumnBase
	{
		public Indicators.RccBosStructure RccBosStructure(int strength, bool mostrarGuia)
		{
			return indicator.RccBosStructure(Input, strength, mostrarGuia);
		}

		public Indicators.RccBosStructure RccBosStructure(ISeries<double> input, int strength, bool mostrarGuia)
		{
			return indicator.RccBosStructure(input, strength, mostrarGuia);
		}
	}
}

namespace NinjaTrader.NinjaScript.Strategies
{
	public partial class Strategy : NinjaTrader.Gui.NinjaScript.StrategyRenderBase
	{
		public Indicators.RccBosStructure RccBosStructure(int strength, bool mostrarGuia)
		{
			return indicator.RccBosStructure(Input, strength, mostrarGuia);
		}

		public Indicators.RccBosStructure RccBosStructure(ISeries<double> input, int strength, bool mostrarGuia)
		{
			return indicator.RccBosStructure(input, strength, mostrarGuia);
		}
	}
}
#endregion

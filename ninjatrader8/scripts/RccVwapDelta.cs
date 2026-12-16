// RCC Distancia al VWAP (ATR) para NinjaTrader 8.
// Categoria: Volumen | Generado y validado con esquema tipado Serde (serde-rs/serde).
// Copia este archivo en Documentos\NinjaTrader 8\bin\Custom\Indicators\ y compila con F5.
// Solo analisis y dibujo sobre el grafico. No envia ordenes.
#region Using declarations
using System;
using System.Collections.Generic;
using System.ComponentModel;
using System.ComponentModel.DataAnnotations;
using System.Globalization;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Documents;
using System.Windows.Input;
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
	public class RccVwapDelta : Indicator
	{
		private double cumPv;
		private double cumVol;
		private Border guideCard;

		protected override void OnStateChange()
		{
			if (State == State.SetDefaults)
			{
				Name = "RCC Distancia al VWAP (ATR)";
				Description = "Mide cuántas veces el ATR se alejó el precio respecto al VWAP de sesión. No envia ordenes.";
				Calculate = Calculate.OnBarClose;
				IsOverlay = false;
				DisplayInDataBox = true;
				DrawOnPricePanel = false;
				PaintPriceMarkers = false;
				IsSuspendedWhileInactive = true;
				AtrPeriod = 14;
				AddPlot(new Stroke(Brushes.RoyalBlue, 2), PlotStyle.Bar, "DistVWAP");
				AddLine(Brushes.Crimson, 2.0, "+2 ATR");
				AddLine(Brushes.Gray, 0, "VWAP");
				AddLine(Brushes.ForestGreen, -2.0, "-2 ATR");
				MostrarGuia = true;
			}
			else if (State == State.Historical)
			{
				if (ChartControl != null)
					ChartControl.Dispatcher.InvokeAsync(new Action(MountGuideCard));
			}
			else if (State == State.Terminated)
			{
				if (ChartControl != null)
					ChartControl.Dispatcher.InvokeAsync(new Action(UnmountGuideCard));
			}
		}

		private static SolidColorBrush FrozenBrush(byte r, byte g, byte b)
		{
			SolidColorBrush brush = new SolidColorBrush(Color.FromRgb(r, g, b));
			brush.Freeze();
			return brush;
		}

		// Borde del skin, como el AddOn (https://github.com/HalfTick/NinjaTraderAddOnProject, MIT).
		private static Brush SkinBrush(string key, Brush fallback)
		{
			try
			{
				if (Application.Current != null)
				{
					Brush skin = Application.Current.TryFindResource(key) as Brush;
					if (skin != null) return skin;
				}
			}
			catch (Exception) { }
			return fallback;
		}

		private void MountGuideCard()
		{
			if (!MostrarGuia || ChartControl == null || guideCard != null) return;
			FontFamily font = new FontFamily("Segoe UI");
			Border card = new Border
			{
				// Superficie Fluent de WPF-UI (https://github.com/lepoco/wpfui, MIT): #2D2D2D, borde #454545, radio 8.
				Background = FrozenBrush(45, 45, 45),
				BorderBrush = SkinBrush("BorderThinBrush", FrozenBrush(69, 69, 69)),
				BorderThickness = new Thickness(1),
				CornerRadius = new CornerRadius(8),
				Padding = new Thickness(12, 10, 12, 10),
				Margin = new Thickness(12),
				MaxWidth = 340,
				HorizontalAlignment = HorizontalAlignment.Left,
				VerticalAlignment = VerticalAlignment.Bottom
			};
			TextElement.SetForeground(card, Brushes.White);
			TextElement.SetFontFamily(card, font);
			Style textStyle = new Style(typeof(TextBlock));
			textStyle.Setters.Add(new Setter(TextBlock.ForegroundProperty, Brushes.White));
			textStyle.Setters.Add(new Setter(TextBlock.FontFamilyProperty, font));
			card.Resources[typeof(TextBlock)] = textStyle;

			bool open = true;
			TextBlock arrow = new TextBlock { Text = "▾", Foreground = Brushes.White, FontSize = 11.5, FontWeight = FontWeights.Bold, Margin = new Thickness(8, 0, 0, 0), VerticalAlignment = VerticalAlignment.Center };
			Border badge = new Border
			{
				Background = FrozenBrush(32, 32, 32),
				BorderBrush = FrozenBrush(96, 205, 255),
				BorderThickness = new Thickness(1),
				CornerRadius = new CornerRadius(4),
				Padding = new Thickness(6, 1, 6, 1),
				Margin = new Thickness(8, 0, 0, 0),
				VerticalAlignment = VerticalAlignment.Center,
				Child = new TextBlock { Text = "Volumen", Foreground = Brushes.White, FontSize = 10, FontWeight = FontWeights.SemiBold }
			};
			Grid headerGrid = new Grid();
			headerGrid.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
			headerGrid.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
			headerGrid.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
			TextBlock title = new TextBlock { Text = "RCC Distancia al VWAP (ATR)", Foreground = Brushes.White, FontSize = 12.5, FontWeight = FontWeights.Bold, VerticalAlignment = VerticalAlignment.Center };
			Grid.SetColumn(title, 0);
			Grid.SetColumn(badge, 1);
			Grid.SetColumn(arrow, 2);
			headerGrid.Children.Add(title);
			headerGrid.Children.Add(badge);
			headerGrid.Children.Add(arrow);

			Border headerBar = new Border { Background = Brushes.Transparent, Cursor = Cursors.Hand, Child = headerGrid };
			StackPanel body = new StackPanel();
			body.Children.Add(new TextBlock { Text = "Que poner en cada campo (Ctrl+I):", Foreground = Brushes.White, FontSize = 11, FontWeight = FontWeights.Bold, Margin = new Thickness(0, 0, 0, 2) });
			body.Children.Add(new TextBlock { Text = "Periodo ATR=14", Foreground = Brushes.White, FontSize = 11, TextWrapping = TextWrapping.Wrap, Margin = new Thickness(0, 0, 0, 5) });
			body.Children.Add(new TextBlock { Text = "Que esperar al ejecutar:", Foreground = Brushes.White, FontSize = 11, FontWeight = FontWeights.Bold, Margin = new Thickness(0, 0, 0, 2) });
			body.Children.Add(new TextBlock { Text = "Mide cuántas veces el ATR se alejó el precio respecto al VWAP de sesión.", Foreground = Brushes.White, FontSize = 11, TextWrapping = TextWrapping.Wrap });

			Border bodyBox = new Border
			{
				BorderBrush = FrozenBrush(69, 69, 69),
				BorderThickness = new Thickness(0, 1, 0, 0),
				Margin = new Thickness(0, 6, 0, 0),
				Padding = new Thickness(0, 6, 0, 0),
				Visibility = Visibility.Visible,
				Child = body
			};
			headerBar.MouseLeftButtonDown += delegate(object s, MouseButtonEventArgs e)
			{
				open = !open;
				arrow.Text = open ? "▾" : "▸";
				bodyBox.Visibility = open ? Visibility.Visible : Visibility.Collapsed;
				e.Handled = true;
			};

			StackPanel root = new StackPanel();
			root.Children.Add(headerBar);
			root.Children.Add(bodyBox);
			card.Child = root;
			guideCard = card;
			UserControlCollection.Add(guideCard);
		}

		private void UnmountGuideCard()
		{
			if (guideCard != null)
			{
				UserControlCollection.Remove(guideCard);
				guideCard = null;
			}
		}

		protected override void OnBarUpdate()
		{
			if (Bars.IsFirstBarOfSession || CurrentBar == 0) { cumPv = 0; cumVol = 0; }
			double tp = (High[0] + Low[0] + Close[0]) / 3.0;
			double v = Math.Max(1.0, Volume[0]);
			cumPv += tp * v; cumVol += v;
			if (CurrentBar < AtrPeriod) return;
			double vwap = cumPv / cumVol;
			double d = (Close[0] - vwap) / Math.Max(TickSize, ATR(AtrPeriod)[0]);
			Values[0][0] = d;
			PlotBrushes[0][0] = d >= 0 ? Brushes.ForestGreen : Brushes.Crimson;
		}

		[NinjaScriptProperty]
		[Range(2, int.MaxValue)]
		[Display(Name = "Periodo ATR", Order = 1, GroupName = "Parametros")]
		public int AtrPeriod { get; set; }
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
		private RccVwapDelta[] cacheRccVwapDelta;
		public RccVwapDelta RccVwapDelta(int atrPeriod, bool mostrarGuia)
		{
			return RccVwapDelta(Input, atrPeriod, mostrarGuia);
		}

		public RccVwapDelta RccVwapDelta(ISeries<double> input, int atrPeriod, bool mostrarGuia)
		{
			if (cacheRccVwapDelta != null)
				for (int idx = 0; idx < cacheRccVwapDelta.Length; idx++)
					if (cacheRccVwapDelta[idx] != null && cacheRccVwapDelta[idx].AtrPeriod == atrPeriod && cacheRccVwapDelta[idx].MostrarGuia == mostrarGuia && cacheRccVwapDelta[idx].EqualsInput(input))
						return cacheRccVwapDelta[idx];
			return CacheIndicator<RccVwapDelta>(new RccVwapDelta() { AtrPeriod = atrPeriod, MostrarGuia = mostrarGuia }, input, ref cacheRccVwapDelta);
		}
	}
}

namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns
{
	public partial class MarketAnalyzerColumn : MarketAnalyzerColumnBase
	{
		public Indicators.RccVwapDelta RccVwapDelta(int atrPeriod, bool mostrarGuia)
		{
			return indicator.RccVwapDelta(Input, atrPeriod, mostrarGuia);
		}

		public Indicators.RccVwapDelta RccVwapDelta(ISeries<double> input, int atrPeriod, bool mostrarGuia)
		{
			return indicator.RccVwapDelta(input, atrPeriod, mostrarGuia);
		}
	}
}

namespace NinjaTrader.NinjaScript.Strategies
{
	public partial class Strategy : NinjaTrader.Gui.NinjaScript.StrategyRenderBase
	{
		public Indicators.RccVwapDelta RccVwapDelta(int atrPeriod, bool mostrarGuia)
		{
			return indicator.RccVwapDelta(Input, atrPeriod, mostrarGuia);
		}

		public Indicators.RccVwapDelta RccVwapDelta(ISeries<double> input, int atrPeriod, bool mostrarGuia)
		{
			return indicator.RccVwapDelta(input, atrPeriod, mostrarGuia);
		}
	}
}
#endregion

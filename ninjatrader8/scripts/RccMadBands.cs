// RCC Bandas Mediana ± MAD para NinjaTrader 8.
// Categoria: Estadística | Generado y validado con esquema tipado Serde (serde-rs/serde).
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
	public class RccMadBands : Indicator
	{
		private Border guideCard;

		protected override void OnStateChange()
		{
			if (State == State.SetDefaults)
			{
				Name = "RCC Bandas Mediana ± MAD";
				Description = "Bandas robustas construidas con Mediana ± 2.5× Desviación Absoluta Mediana (MAD). No envia ordenes.";
				Calculate = Calculate.OnBarClose;
				IsOverlay = true;
				DisplayInDataBox = true;
				DrawOnPricePanel = true;
				PaintPriceMarkers = false;
				IsSuspendedWhileInactive = true;
				Period = 21;
				Multiplier = 2.5;
				AddPlot(new Stroke(Brushes.Gold, 2), PlotStyle.Line, "Mediana");
				AddPlot(new Stroke(Brushes.SteelBlue, 2), PlotStyle.Line, "UpperMAD");
				AddPlot(new Stroke(Brushes.SteelBlue, 2), PlotStyle.Line, "LowerMAD");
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

		private void MountGuideCard()
		{
			if (!MostrarGuia || ChartControl == null || guideCard != null) return;
			FontFamily font = new FontFamily("Segoe UI");
			Border card = new Border
			{
				Background = Brushes.White,
				BorderBrush = FrozenBrush(212, 212, 216),
				BorderThickness = new Thickness(1.5),
				CornerRadius = new CornerRadius(10),
				Padding = new Thickness(10, 8, 10, 8),
				Margin = new Thickness(12),
				MaxWidth = 340,
				HorizontalAlignment = HorizontalAlignment.Left,
				VerticalAlignment = VerticalAlignment.Bottom
			};
			TextElement.SetForeground(card, Brushes.Black);
			TextElement.SetFontFamily(card, font);
			Style textStyle = new Style(typeof(TextBlock));
			textStyle.Setters.Add(new Setter(TextBlock.ForegroundProperty, Brushes.Black));
			textStyle.Setters.Add(new Setter(TextBlock.FontFamilyProperty, font));
			card.Resources[typeof(TextBlock)] = textStyle;

			bool open = true;
			TextBlock arrow = new TextBlock { Text = "▾", Foreground = Brushes.Black, FontSize = 11.5, FontWeight = FontWeights.Bold, Margin = new Thickness(8, 0, 0, 0), VerticalAlignment = VerticalAlignment.Center };
			Border badge = new Border
			{
				Background = FrozenBrush(244, 244, 245),
				BorderBrush = FrozenBrush(212, 212, 216),
				BorderThickness = new Thickness(1),
				CornerRadius = new CornerRadius(5),
				Padding = new Thickness(6, 1, 6, 1),
				Margin = new Thickness(8, 0, 0, 0),
				VerticalAlignment = VerticalAlignment.Center,
				Child = new TextBlock { Text = "Estadística", Foreground = Brushes.Black, FontSize = 10, FontWeight = FontWeights.SemiBold }
			};
			Grid headerGrid = new Grid();
			headerGrid.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
			headerGrid.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
			headerGrid.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
			TextBlock title = new TextBlock { Text = "RCC Bandas Mediana ± MAD", Foreground = Brushes.Black, FontSize = 12.5, FontWeight = FontWeights.Bold, VerticalAlignment = VerticalAlignment.Center };
			Grid.SetColumn(title, 0);
			Grid.SetColumn(badge, 1);
			Grid.SetColumn(arrow, 2);
			headerGrid.Children.Add(title);
			headerGrid.Children.Add(badge);
			headerGrid.Children.Add(arrow);

			Border headerBar = new Border { Background = Brushes.White, Cursor = Cursors.Hand, Child = headerGrid };
			StackPanel body = new StackPanel();
			body.Children.Add(new TextBlock { Text = "Que poner en cada campo (Ctrl+I):", Foreground = Brushes.Black, FontSize = 11, FontWeight = FontWeights.Bold, Margin = new Thickness(0, 0, 0, 2) });
			body.Children.Add(new TextBlock { Text = "Periodo=21 | Multiplicador / Umbral=2.5", Foreground = Brushes.Black, FontSize = 11, TextWrapping = TextWrapping.Wrap, Margin = new Thickness(0, 0, 0, 5) });
			body.Children.Add(new TextBlock { Text = "Que esperar al ejecutar:", Foreground = Brushes.Black, FontSize = 11, FontWeight = FontWeights.Bold, Margin = new Thickness(0, 0, 0, 2) });
			body.Children.Add(new TextBlock { Text = "Bandas robustas construidas con Mediana ± 2.5× Desviación Absoluta Mediana (MAD).", Foreground = Brushes.Black, FontSize = 11, TextWrapping = TextWrapping.Wrap });

			Border bodyBox = new Border
			{
				BorderBrush = FrozenBrush(228, 228, 231),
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
			if (CurrentBar < Period) return;
			double[] arr = new double[Period];
			for (int i = 0; i < Period; i++) arr[i] = Close[i];
			Array.Sort(arr);
			double med = arr[Period / 2];
			double[] dev = new double[Period];
			for (int i = 0; i < Period; i++) dev[i] = Math.Abs(Close[i] - med);
			Array.Sort(dev);
			double mad = dev[Period / 2];
			Values[0][0] = med;
			Values[1][0] = med + mad * Multiplier;
			Values[2][0] = med - mad * Multiplier;
		}

		[NinjaScriptProperty]
		[Range(1, int.MaxValue)]
		[Display(Name = "Periodo", Order = 1, GroupName = "Parametros")]
		public int Period { get; set; }
		[NinjaScriptProperty]
		[Range(0, double.MaxValue)]
		[Display(Name = "Multiplicador / Umbral", Order = 2, GroupName = "Parametros")]
		public double Multiplier { get; set; }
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
		private RccMadBands[] cacheRccMadBands;
		public RccMadBands RccMadBands(int period, double multiplier, bool mostrarGuia)
		{
			return RccMadBands(Input, period, multiplier, mostrarGuia);
		}

		public RccMadBands RccMadBands(ISeries<double> input, int period, double multiplier, bool mostrarGuia)
		{
			if (cacheRccMadBands != null)
				for (int idx = 0; idx < cacheRccMadBands.Length; idx++)
					if (cacheRccMadBands[idx] != null && cacheRccMadBands[idx].Period == period && Math.Abs(cacheRccMadBands[idx].Multiplier - multiplier) < 1e-9 && cacheRccMadBands[idx].MostrarGuia == mostrarGuia && cacheRccMadBands[idx].EqualsInput(input))
						return cacheRccMadBands[idx];
			return CacheIndicator<RccMadBands>(new RccMadBands() { Period = period, Multiplier = multiplier, MostrarGuia = mostrarGuia }, input, ref cacheRccMadBands);
		}
	}
}

namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns
{
	public partial class MarketAnalyzerColumn : MarketAnalyzerColumnBase
	{
		public Indicators.RccMadBands RccMadBands(int period, double multiplier, bool mostrarGuia)
		{
			return indicator.RccMadBands(Input, period, multiplier, mostrarGuia);
		}

		public Indicators.RccMadBands RccMadBands(ISeries<double> input, int period, double multiplier, bool mostrarGuia)
		{
			return indicator.RccMadBands(input, period, multiplier, mostrarGuia);
		}
	}
}

namespace NinjaTrader.NinjaScript.Strategies
{
	public partial class Strategy : NinjaTrader.Gui.NinjaScript.StrategyRenderBase
	{
		public Indicators.RccMadBands RccMadBands(int period, double multiplier, bool mostrarGuia)
		{
			return indicator.RccMadBands(Input, period, multiplier, mostrarGuia);
		}

		public Indicators.RccMadBands RccMadBands(ISeries<double> input, int period, double multiplier, bool mostrarGuia)
		{
			return indicator.RccMadBands(input, period, multiplier, mostrarGuia);
		}
	}
}
#endregion

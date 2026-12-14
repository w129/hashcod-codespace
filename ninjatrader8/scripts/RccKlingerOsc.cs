// RCC Oscilador Klinger para NinjaTrader 8.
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
	public class RccKlingerOsc : Indicator
	{
		private Series<double> vf;
		private Border guideCard;

		protected override void OnStateChange()
		{
			if (State == State.SetDefaults)
			{
				Name = "RCC Oscilador Klinger";
				Description = "KVO de flujo de volumen de largo vs corto plazo con línea de señal EMA 13. No envia ordenes.";
				Calculate = Calculate.OnBarClose;
				IsOverlay = false;
				DisplayInDataBox = true;
				DrawOnPricePanel = false;
				PaintPriceMarkers = false;
				IsSuspendedWhileInactive = true;
				FastPeriod = 34;
				SlowPeriod = 55;
				SignalPeriod = 13;
				AddPlot(new Stroke(Brushes.RoyalBlue, 2), PlotStyle.Line, "KVO");
				AddPlot(new Stroke(Brushes.DarkOrange, 2), PlotStyle.Line, "Signal");
				AddLine(Brushes.Gray, 0, "Cero");
				MostrarGuia = true;
			}
			else if (State == State.DataLoaded)
			{
				vf = new Series<double>(this);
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
				Child = new TextBlock { Text = "Volumen", Foreground = Brushes.Black, FontSize = 10, FontWeight = FontWeights.SemiBold }
			};
			Grid headerGrid = new Grid();
			headerGrid.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
			headerGrid.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
			headerGrid.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
			TextBlock title = new TextBlock { Text = "RCC Oscilador Klinger", Foreground = Brushes.Black, FontSize = 12.5, FontWeight = FontWeights.Bold, VerticalAlignment = VerticalAlignment.Center };
			Grid.SetColumn(title, 0);
			Grid.SetColumn(badge, 1);
			Grid.SetColumn(arrow, 2);
			headerGrid.Children.Add(title);
			headerGrid.Children.Add(badge);
			headerGrid.Children.Add(arrow);

			Border headerBar = new Border { Background = Brushes.White, Cursor = Cursors.Hand, Child = headerGrid };
			StackPanel body = new StackPanel();
			body.Children.Add(new TextBlock { Text = "Que poner en cada campo (Ctrl+I):", Foreground = Brushes.Black, FontSize = 11, FontWeight = FontWeights.Bold, Margin = new Thickness(0, 0, 0, 2) });
			body.Children.Add(new TextBlock { Text = "Rapida=34 | Lenta=55 | Senal=13", Foreground = Brushes.Black, FontSize = 11, TextWrapping = TextWrapping.Wrap, Margin = new Thickness(0, 0, 0, 5) });
			body.Children.Add(new TextBlock { Text = "Que esperar al ejecutar:", Foreground = Brushes.Black, FontSize = 11, FontWeight = FontWeights.Bold, Margin = new Thickness(0, 0, 0, 2) });
			body.Children.Add(new TextBlock { Text = "KVO de flujo de volumen de largo vs corto plazo con línea de señal EMA 13.", Foreground = Brushes.Black, FontSize = 11, TextWrapping = TextWrapping.Wrap });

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
			if (CurrentBar < 1) { vf[0] = 0; return; }
			double hlc0 = High[0] + Low[0] + Close[0];
			double hlc1 = High[1] + Low[1] + Close[1];
			double trend = hlc0 >= hlc1 ? 1.0 : -1.0;
			vf[0] = Volume[0] * trend;
			if (CurrentBar < SlowPeriod) return;
			double kvo = EMA(vf, FastPeriod)[0] - EMA(vf, SlowPeriod)[0];
			Values[0][0] = kvo;
			Values[1][0] = EMA(Values[0], SignalPeriod)[0];
		}

		[NinjaScriptProperty]
		[Range(2, int.MaxValue)]
		[Display(Name = "Rapida", Order = 1, GroupName = "Parametros")]
		public int FastPeriod { get; set; }
		[NinjaScriptProperty]
		[Range(5, int.MaxValue)]
		[Display(Name = "Lenta", Order = 2, GroupName = "Parametros")]
		public int SlowPeriod { get; set; }
		[NinjaScriptProperty]
		[Range(2, int.MaxValue)]
		[Display(Name = "Senal", Order = 3, GroupName = "Parametros")]
		public int SignalPeriod { get; set; }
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
		private RccKlingerOsc[] cacheRccKlingerOsc;
		public RccKlingerOsc RccKlingerOsc(int fastPeriod, int slowPeriod, int signalPeriod, bool mostrarGuia)
		{
			return RccKlingerOsc(Input, fastPeriod, slowPeriod, signalPeriod, mostrarGuia);
		}

		public RccKlingerOsc RccKlingerOsc(ISeries<double> input, int fastPeriod, int slowPeriod, int signalPeriod, bool mostrarGuia)
		{
			if (cacheRccKlingerOsc != null)
				for (int idx = 0; idx < cacheRccKlingerOsc.Length; idx++)
					if (cacheRccKlingerOsc[idx] != null && cacheRccKlingerOsc[idx].FastPeriod == fastPeriod && cacheRccKlingerOsc[idx].SlowPeriod == slowPeriod && cacheRccKlingerOsc[idx].SignalPeriod == signalPeriod && cacheRccKlingerOsc[idx].MostrarGuia == mostrarGuia && cacheRccKlingerOsc[idx].EqualsInput(input))
						return cacheRccKlingerOsc[idx];
			return CacheIndicator<RccKlingerOsc>(new RccKlingerOsc() { FastPeriod = fastPeriod, SlowPeriod = slowPeriod, SignalPeriod = signalPeriod, MostrarGuia = mostrarGuia }, input, ref cacheRccKlingerOsc);
		}
	}
}

namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns
{
	public partial class MarketAnalyzerColumn : MarketAnalyzerColumnBase
	{
		public Indicators.RccKlingerOsc RccKlingerOsc(int fastPeriod, int slowPeriod, int signalPeriod, bool mostrarGuia)
		{
			return indicator.RccKlingerOsc(Input, fastPeriod, slowPeriod, signalPeriod, mostrarGuia);
		}

		public Indicators.RccKlingerOsc RccKlingerOsc(ISeries<double> input, int fastPeriod, int slowPeriod, int signalPeriod, bool mostrarGuia)
		{
			return indicator.RccKlingerOsc(input, fastPeriod, slowPeriod, signalPeriod, mostrarGuia);
		}
	}
}

namespace NinjaTrader.NinjaScript.Strategies
{
	public partial class Strategy : NinjaTrader.Gui.NinjaScript.StrategyRenderBase
	{
		public Indicators.RccKlingerOsc RccKlingerOsc(int fastPeriod, int slowPeriod, int signalPeriod, bool mostrarGuia)
		{
			return indicator.RccKlingerOsc(Input, fastPeriod, slowPeriod, signalPeriod, mostrarGuia);
		}

		public Indicators.RccKlingerOsc RccKlingerOsc(ISeries<double> input, int fastPeriod, int slowPeriod, int signalPeriod, bool mostrarGuia)
		{
			return indicator.RccKlingerOsc(input, fastPeriod, slowPeriod, signalPeriod, mostrarGuia);
		}
	}
}
#endregion

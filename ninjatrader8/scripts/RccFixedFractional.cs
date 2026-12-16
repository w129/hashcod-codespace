// RCC Tabla Riesgo Fraccional para NinjaTrader 8.
// Categoria: Riesgo | Generado y validado con esquema tipado Serde (serde-rs/serde).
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
	public class RccFixedFractional : Indicator
	{
		private Border guideCard;
		private TextBlock hudValue;
		private string lastHudText = "";

		protected override void OnStateChange()
		{
			if (State == State.SetDefaults)
			{
				Name = "RCC Tabla Riesgo Fraccional";
				Description = "Muestra contratos exactos para 0.25%, 0.50% y 1.00% de riesgo con el stop actual. No envia ordenes.";
				Calculate = Calculate.OnBarClose;
				IsOverlay = true;
				DisplayInDataBox = true;
				DrawOnPricePanel = true;
				PaintPriceMarkers = false;
				IsSuspendedWhileInactive = true;
				ParamA = 50000;
				ParamB = 20;
				ParamC = 0.5;
				MostrarGuia = true;
			}
			else if (State == State.Historical)
			{
				if (ChartControl != null)
					ChartControl.Dispatcher.InvokeAsync(new Action(MountGuideCard));
			}
			else if (State == State.Transition)
			{
				if (ChartControl != null)
					ChartControl.Dispatcher.InvokeAsync(new Action(SyncHudText));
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

		private void UpdateHud(string text)
		{
			lastHudText = text ?? "";
			if (ChartControl == null) return;
			if (State != State.Realtime && CurrentBar < Count - 2) return;
			ChartControl.Dispatcher.InvokeAsync(new Action(SyncHudText));
		}

		private void SyncHudText()
		{
			if (hudValue != null && !string.IsNullOrEmpty(lastHudText))
				hudValue.Text = lastHudText;
		}

		private void MountGuideCard()
		{
			if (ChartControl == null || guideCard != null) return;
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
				MaxWidth = 360,
				HorizontalAlignment = HorizontalAlignment.Right,
				VerticalAlignment = VerticalAlignment.Top
			};
			TextElement.SetForeground(card, Brushes.White);
			TextElement.SetFontFamily(card, font);
			Style textStyle = new Style(typeof(TextBlock));
			textStyle.Setters.Add(new Setter(TextBlock.ForegroundProperty, Brushes.White));
			textStyle.Setters.Add(new Setter(TextBlock.FontFamilyProperty, font));
			card.Resources[typeof(TextBlock)] = textStyle;

			bool open = MostrarGuia;
			TextBlock arrow = new TextBlock { Text = open ? "▾" : "▸", Foreground = Brushes.White, FontSize = 11.5, FontWeight = FontWeights.Bold, Margin = new Thickness(8, 0, 0, 0), VerticalAlignment = VerticalAlignment.Center };
			Border badge = new Border
			{
				Background = FrozenBrush(32, 32, 32),
				BorderBrush = FrozenBrush(96, 205, 255),
				BorderThickness = new Thickness(1),
				CornerRadius = new CornerRadius(4),
				Padding = new Thickness(6, 1, 6, 1),
				Margin = new Thickness(8, 0, 0, 0),
				VerticalAlignment = VerticalAlignment.Center,
				Child = new TextBlock { Text = "Riesgo", Foreground = Brushes.White, FontSize = 10, FontWeight = FontWeights.SemiBold }
			};
			Grid headerGrid = new Grid();
			headerGrid.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
			headerGrid.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
			headerGrid.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
			TextBlock title = new TextBlock { Text = "RCC Tabla Riesgo Fraccional", Foreground = Brushes.White, FontSize = 12.5, FontWeight = FontWeights.Bold, VerticalAlignment = VerticalAlignment.Center };
			Grid.SetColumn(title, 0);
			Grid.SetColumn(badge, 1);
			Grid.SetColumn(arrow, 2);
			headerGrid.Children.Add(title);
			headerGrid.Children.Add(badge);
			headerGrid.Children.Add(arrow);

			Border headerBar = new Border { Background = Brushes.Transparent, Cursor = Cursors.Hand, Child = headerGrid };
			hudValue = new TextBlock
			{
				Text = string.IsNullOrEmpty(lastHudText) ? "Calculando..." : lastHudText,
				Foreground = Brushes.White,
				FontSize = 12.5,
				FontWeight = FontWeights.Bold,
				TextWrapping = TextWrapping.Wrap
			};
			Border hudBox = new Border
			{
				Background = FrozenBrush(244, 244, 245),
				BorderBrush = FrozenBrush(212, 212, 216),
				BorderThickness = new Thickness(1),
				CornerRadius = new CornerRadius(7),
				Padding = new Thickness(8, 6, 8, 6),
				Margin = new Thickness(0, 6, 0, 0),
				Child = hudValue
			};
			StackPanel body = new StackPanel();
			body.Children.Add(new TextBlock { Text = "Que poner en cada campo (Ctrl+I):", Foreground = Brushes.White, FontSize = 11, FontWeight = FontWeights.Bold, Margin = new Thickness(0, 0, 0, 2) });
			body.Children.Add(new TextBlock { Text = "Parametro principal=50000 | Parametro secundario=20 | Parametro auxiliar=0.5", Foreground = Brushes.White, FontSize = 11, TextWrapping = TextWrapping.Wrap, Margin = new Thickness(0, 0, 0, 5) });
			body.Children.Add(new TextBlock { Text = "Que esperar al ejecutar:", Foreground = Brushes.White, FontSize = 11, FontWeight = FontWeights.Bold, Margin = new Thickness(0, 0, 0, 2) });
			body.Children.Add(new TextBlock { Text = "Muestra contratos exactos para 0.25%, 0.50% y 1.00% de riesgo con el stop actual.", Foreground = Brushes.White, FontSize = 11, TextWrapping = TextWrapping.Wrap });

			Border bodyBox = new Border
			{
				BorderBrush = FrozenBrush(69, 69, 69),
				BorderThickness = new Thickness(0, 1, 0, 0),
				Margin = new Thickness(0, 6, 0, 0),
				Padding = new Thickness(0, 6, 0, 0),
				Visibility = open ? Visibility.Visible : Visibility.Collapsed,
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
			root.Children.Add(hudBox);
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
				hudValue = null;
			}
		}

		protected override void OnBarUpdate()
		{
			double risk1 = Math.Max(1e-6, ParamB * Instrument.MasterInstrument.PointValue);
			int c25 = (int)Math.Floor((ParamA * 0.0025) / risk1);
			int c50 = (int)Math.Floor((ParamA * 0.0050) / risk1);
			int c100 = (int)Math.Floor((ParamA * 0.0100) / risk1);
			string txt = string.Format(CultureInfo.InvariantCulture, "0.25%: {0} cts | 0.50%: {1} cts | 1.00%: {2} cts", c25, c50, c100);
			UpdateHud(txt);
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
		private RccFixedFractional[] cacheRccFixedFractional;
		public RccFixedFractional RccFixedFractional(double paramA, double paramB, double paramC, bool mostrarGuia)
		{
			return RccFixedFractional(Input, paramA, paramB, paramC, mostrarGuia);
		}

		public RccFixedFractional RccFixedFractional(ISeries<double> input, double paramA, double paramB, double paramC, bool mostrarGuia)
		{
			if (cacheRccFixedFractional != null)
				for (int idx = 0; idx < cacheRccFixedFractional.Length; idx++)
					if (cacheRccFixedFractional[idx] != null && Math.Abs(cacheRccFixedFractional[idx].ParamA - paramA) < 1e-9 && Math.Abs(cacheRccFixedFractional[idx].ParamB - paramB) < 1e-9 && Math.Abs(cacheRccFixedFractional[idx].ParamC - paramC) < 1e-9 && cacheRccFixedFractional[idx].MostrarGuia == mostrarGuia && cacheRccFixedFractional[idx].EqualsInput(input))
						return cacheRccFixedFractional[idx];
			return CacheIndicator<RccFixedFractional>(new RccFixedFractional() { ParamA = paramA, ParamB = paramB, ParamC = paramC, MostrarGuia = mostrarGuia }, input, ref cacheRccFixedFractional);
		}
	}
}

namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns
{
	public partial class MarketAnalyzerColumn : MarketAnalyzerColumnBase
	{
		public Indicators.RccFixedFractional RccFixedFractional(double paramA, double paramB, double paramC, bool mostrarGuia)
		{
			return indicator.RccFixedFractional(Input, paramA, paramB, paramC, mostrarGuia);
		}

		public Indicators.RccFixedFractional RccFixedFractional(ISeries<double> input, double paramA, double paramB, double paramC, bool mostrarGuia)
		{
			return indicator.RccFixedFractional(input, paramA, paramB, paramC, mostrarGuia);
		}
	}
}

namespace NinjaTrader.NinjaScript.Strategies
{
	public partial class Strategy : NinjaTrader.Gui.NinjaScript.StrategyRenderBase
	{
		public Indicators.RccFixedFractional RccFixedFractional(double paramA, double paramB, double paramC, bool mostrarGuia)
		{
			return indicator.RccFixedFractional(Input, paramA, paramB, paramC, mostrarGuia);
		}

		public Indicators.RccFixedFractional RccFixedFractional(ISeries<double> input, double paramA, double paramB, double paramC, bool mostrarGuia)
		{
			return indicator.RccFixedFractional(input, paramA, paramB, paramC, mostrarGuia);
		}
	}
}
#endregion

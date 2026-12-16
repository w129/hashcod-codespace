// RCC Sizing por Volatilidad para NinjaTrader 8.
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
	public class RccVolatilityTarget : Indicator
	{
		private Border guideCard;
		private TextBlock hudValue;
		private string lastHudText = "";

		protected override void OnStateChange()
		{
			if (State == State.SetDefaults)
			{
				Name = "RCC Sizing por Volatilidad";
				Description = "Ajusta la cantidad sugerida de contratos para mantener constante el riesgo en dólares con ATR. No envia ordenes.";
				Calculate = Calculate.OnBarClose;
				IsOverlay = true;
				DisplayInDataBox = true;
				DrawOnPricePanel = true;
				PaintPriceMarkers = false;
				IsSuspendedWhileInactive = true;
				ParamA = 250;
				ParamB = 14;
				ParamC = 1.5;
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
			TextBlock title = new TextBlock { Text = "RCC Sizing por Volatilidad", Foreground = Brushes.White, FontSize = 12.5, FontWeight = FontWeights.Bold, VerticalAlignment = VerticalAlignment.Center };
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
			body.Children.Add(new TextBlock { Text = "Parametro principal=250 | Parametro secundario=14 | Parametro auxiliar=1.5", Foreground = Brushes.White, FontSize = 11, TextWrapping = TextWrapping.Wrap, Margin = new Thickness(0, 0, 0, 5) });
			body.Children.Add(new TextBlock { Text = "Que esperar al ejecutar:", Foreground = Brushes.White, FontSize = 11, FontWeight = FontWeights.Bold, Margin = new Thickness(0, 0, 0, 2) });
			body.Children.Add(new TextBlock { Text = "Ajusta la cantidad sugerida de contratos para mantener constante el riesgo en dólares con ATR.", Foreground = Brushes.White, FontSize = 11, TextWrapping = TextWrapping.Wrap });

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
			if (CurrentBar < (int)Math.Max(2, ParamB)) return;
			double atrPts = ATR((int)Math.Max(2, ParamB))[0] * Math.Max(0.25, ParamC);
			double risk1 = Math.Max(1e-6, atrPts * Instrument.MasterInstrument.PointValue);
			int cts = (int)Math.Floor(ParamA / risk1);
			string txt = string.Format(CultureInfo.InvariantCulture, "Sizing Vol: {0} cts | ATR stop {1:0.00} pts (${2:0.00})", cts, atrPts, risk1);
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
		private RccVolatilityTarget[] cacheRccVolatilityTarget;
		public RccVolatilityTarget RccVolatilityTarget(double paramA, double paramB, double paramC, bool mostrarGuia)
		{
			return RccVolatilityTarget(Input, paramA, paramB, paramC, mostrarGuia);
		}

		public RccVolatilityTarget RccVolatilityTarget(ISeries<double> input, double paramA, double paramB, double paramC, bool mostrarGuia)
		{
			if (cacheRccVolatilityTarget != null)
				for (int idx = 0; idx < cacheRccVolatilityTarget.Length; idx++)
					if (cacheRccVolatilityTarget[idx] != null && Math.Abs(cacheRccVolatilityTarget[idx].ParamA - paramA) < 1e-9 && Math.Abs(cacheRccVolatilityTarget[idx].ParamB - paramB) < 1e-9 && Math.Abs(cacheRccVolatilityTarget[idx].ParamC - paramC) < 1e-9 && cacheRccVolatilityTarget[idx].MostrarGuia == mostrarGuia && cacheRccVolatilityTarget[idx].EqualsInput(input))
						return cacheRccVolatilityTarget[idx];
			return CacheIndicator<RccVolatilityTarget>(new RccVolatilityTarget() { ParamA = paramA, ParamB = paramB, ParamC = paramC, MostrarGuia = mostrarGuia }, input, ref cacheRccVolatilityTarget);
		}
	}
}

namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns
{
	public partial class MarketAnalyzerColumn : MarketAnalyzerColumnBase
	{
		public Indicators.RccVolatilityTarget RccVolatilityTarget(double paramA, double paramB, double paramC, bool mostrarGuia)
		{
			return indicator.RccVolatilityTarget(Input, paramA, paramB, paramC, mostrarGuia);
		}

		public Indicators.RccVolatilityTarget RccVolatilityTarget(ISeries<double> input, double paramA, double paramB, double paramC, bool mostrarGuia)
		{
			return indicator.RccVolatilityTarget(input, paramA, paramB, paramC, mostrarGuia);
		}
	}
}

namespace NinjaTrader.NinjaScript.Strategies
{
	public partial class Strategy : NinjaTrader.Gui.NinjaScript.StrategyRenderBase
	{
		public Indicators.RccVolatilityTarget RccVolatilityTarget(double paramA, double paramB, double paramC, bool mostrarGuia)
		{
			return indicator.RccVolatilityTarget(Input, paramA, paramB, paramC, mostrarGuia);
		}

		public Indicators.RccVolatilityTarget RccVolatilityTarget(ISeries<double> input, double paramA, double paramB, double paramC, bool mostrarGuia)
		{
			return indicator.RccVolatilityTarget(input, paramA, paramB, paramC, mostrarGuia);
		}
	}
}
#endregion

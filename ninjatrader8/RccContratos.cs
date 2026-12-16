// RCC Contratos para NinjaTrader 8.
// Copia este archivo en Documentos\NinjaTrader 8\bin\Custom\Indicators\
// y compila con F5. En el gráfico: Indicators → RCC Contratos.
// Escribe la cantidad en el gráfico. No envía órdenes.
#region Using declarations
using System;
using System.ComponentModel.DataAnnotations;
using System.Globalization;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Documents;
using System.Windows.Input;
using System.Windows.Media;
using NinjaTrader.Data;
using NinjaTrader.Gui;
using NinjaTrader.Gui.Chart;
using NinjaTrader.Gui.Tools;
using NinjaTrader.NinjaScript;
using NinjaTrader.NinjaScript.DrawingTools;
#endregion

namespace NinjaTrader.NinjaScript.Indicators
{
	public class RccContratos : Indicator
	{
		private Border guideCard;
		private TextBlock hudValue;
		private string lastHudText = "";

		protected override void OnStateChange()
		{
			if (State == State.SetDefaults)
			{
				Name = "RCC Contratos";
				Description = "Contratos que caben en el riesgo. No envía órdenes.";
				Calculate = Calculate.OnBarClose;
				IsOverlay = true;
				DisplayInDataBox = false;
				DrawOnPricePanel = true;
				PaintPriceMarkers = false;
				IsSuspendedWhileInactive = true;
				Saldo = 50000;
				RiesgoPorcentaje = 0.50;
				StopPuntos = 20;
				MaximoPorOrden = 5;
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
				Child = new TextBlock { Text = "Base RCC", Foreground = Brushes.White, FontSize = 10, FontWeight = FontWeights.SemiBold }
			};
			Grid headerGrid = new Grid();
			headerGrid.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
			headerGrid.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
			headerGrid.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
			TextBlock title = new TextBlock { Text = "RCC Contratos", Foreground = Brushes.White, FontSize = 12.5, FontWeight = FontWeights.Bold, VerticalAlignment = VerticalAlignment.Center };
			Grid.SetColumn(title, 0);
			Grid.SetColumn(badge, 1);
			Grid.SetColumn(arrow, 2);
			headerGrid.Children.Add(title);
			headerGrid.Children.Add(badge);
			headerGrid.Children.Add(arrow);

			Border headerBar = new Border { Background = Brushes.Transparent, Cursor = Cursors.Hand, Child = headerGrid };
			hudValue = new TextBlock
			{
				Text = string.IsNullOrEmpty(lastHudText) ? "Calculando contratos..." : lastHudText,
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

			string campos = "Saldo=" + Saldo.ToString("0", CultureInfo.InvariantCulture)
				+ " | Riesgo%=" + RiesgoPorcentaje.ToString("0.##", CultureInfo.InvariantCulture)
				+ " | Stop=" + StopPuntos.ToString(CultureInfo.InvariantCulture) + " pts"
				+ " | Max=" + MaximoPorOrden.ToString(CultureInfo.InvariantCulture);
			StackPanel body = new StackPanel();
			body.Children.Add(new TextBlock { Text = "Que poner en cada campo (Ctrl+I):", Foreground = Brushes.White, FontSize = 11, FontWeight = FontWeights.Bold, Margin = new Thickness(0, 0, 0, 2) });
			body.Children.Add(new TextBlock { Text = campos, Foreground = Brushes.White, FontSize = 11, TextWrapping = TextWrapping.Wrap, Margin = new Thickness(0, 0, 0, 5) });
			body.Children.Add(new TextBlock { Text = "Que esperar al ejecutar:", Foreground = Brushes.White, FontSize = 11, FontWeight = FontWeights.Bold, Margin = new Thickness(0, 0, 0, 2) });
			body.Children.Add(new TextBlock { Text = "Muestra arriba la cantidad maxima de contratos y el riesgo real en USD segun el valor del punto.", Foreground = Brushes.White, FontSize = 11, TextWrapping = TextWrapping.Wrap });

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
			UpdateHud(text);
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

		[NinjaScriptProperty]
		[Display(Name = "Mostrar guia en grafico", GroupName = "Visual", Order = 5)]
		public bool MostrarGuia { get; set; }
	}
}

#region NinjaScript generated code. Neither change nor remove.
namespace NinjaTrader.NinjaScript.Indicators
{
	public partial class Indicator : NinjaTrader.Gui.NinjaScript.IndicatorRenderBase
	{
		private RccContratos[] cacheRccContratos;
		public RccContratos RccContratos(double saldo, double riesgoPorcentaje, int stopPuntos, int maximoPorOrden, bool mostrarGuia)
		{
			return RccContratos(Input, saldo, riesgoPorcentaje, stopPuntos, maximoPorOrden, mostrarGuia);
		}

		public RccContratos RccContratos(ISeries<double> input, double saldo, double riesgoPorcentaje, int stopPuntos, int maximoPorOrden, bool mostrarGuia)
		{
			if (cacheRccContratos != null)
				for (int idx = 0; idx < cacheRccContratos.Length; idx++)
					if (cacheRccContratos[idx] != null && cacheRccContratos[idx].Saldo == saldo && cacheRccContratos[idx].RiesgoPorcentaje == riesgoPorcentaje && cacheRccContratos[idx].StopPuntos == stopPuntos && cacheRccContratos[idx].MaximoPorOrden == maximoPorOrden && cacheRccContratos[idx].MostrarGuia == mostrarGuia && cacheRccContratos[idx].EqualsInput(input))
						return cacheRccContratos[idx];
			return CacheIndicator<RccContratos>(new RccContratos(){ Saldo = saldo, RiesgoPorcentaje = riesgoPorcentaje, StopPuntos = stopPuntos, MaximoPorOrden = maximoPorOrden, MostrarGuia = mostrarGuia }, input, ref cacheRccContratos);
		}
	}
}

namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns
{
	public partial class MarketAnalyzerColumn : MarketAnalyzerColumnBase
	{
		public Indicators.RccContratos RccContratos(double saldo, double riesgoPorcentaje, int stopPuntos, int maximoPorOrden, bool mostrarGuia)
		{
			return indicator.RccContratos(Input, saldo, riesgoPorcentaje, stopPuntos, maximoPorOrden, mostrarGuia);
		}

		public Indicators.RccContratos RccContratos(ISeries<double> input, double saldo, double riesgoPorcentaje, int stopPuntos, int maximoPorOrden, bool mostrarGuia)
		{
			return indicator.RccContratos(input, saldo, riesgoPorcentaje, stopPuntos, maximoPorOrden, mostrarGuia);
		}
	}
}

namespace NinjaTrader.NinjaScript.Strategies
{
	public partial class Strategy : NinjaTrader.Gui.NinjaScript.StrategyRenderBase
	{
		public Indicators.RccContratos RccContratos(double saldo, double riesgoPorcentaje, int stopPuntos, int maximoPorOrden, bool mostrarGuia)
		{
			return indicator.RccContratos(Input, saldo, riesgoPorcentaje, stopPuntos, maximoPorOrden, mostrarGuia);
		}

		public Indicators.RccContratos RccContratos(ISeries<double> input, double saldo, double riesgoPorcentaje, int stopPuntos, int maximoPorOrden, bool mostrarGuia)
		{
			return indicator.RccContratos(input, saldo, riesgoPorcentaje, stopPuntos, maximoPorOrden, mostrarGuia);
		}
	}
}
#endregion

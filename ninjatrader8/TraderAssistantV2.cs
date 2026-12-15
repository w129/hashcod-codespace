// Trader Assistant V2 para NinjaTrader 8 (C# 7.3).
// Panel oscuro estilo Chart Trader. NO envía ninguna orden sin autorización:
//  1) hay que pulsar "Autorizar" (cada vez que se carga el indicador) y
//  2) cada orden abre la ventana "Efectuar operación" con Confirmar / Cancelar.
// No genera señales de compra/venta por sí solo y no garantiza resultados.
#region Using declarations
using System;
using System.Collections.Generic;
using System.ComponentModel;
using System.ComponentModel.DataAnnotations;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Text;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Documents;
using System.Windows.Input;
using System.Windows.Media;
using System.Windows.Threading;
using NinjaTrader.Cbi;
using NinjaTrader.Gui;
using NinjaTrader.Gui.Chart;
using NinjaTrader.NinjaScript;
using NinjaTrader.Data;
using NinjaTrader.Core;
#endregion

namespace NinjaTrader.NinjaScript.Indicators
{
	public class TraderAssistantV2 : Indicator
	{
		#region Barra 1 - Propiedades y estado
		private Grid panel;
		private DispatcherTimer timer;
		private bool authorized;
		private Account account;
		private int qty = 1;
		private int tifIndex;
		private int strategyIndex = 1;
		private double lastPrice;
		private readonly string[] strategyNames = new string[] { "Ninguna", "Stop + Objetivo", "Stop + Objetivo + BE/Trailing" };
		private readonly string[] tifNames = new string[] { "DAY", "GTC" };
		private TradePlan plan;
		private DateTime lastChangeUtc = DateTime.MinValue;

		private sealed class TradePlan
		{
			public string AccountName;
			public int Sign;
			public double StopPts;
			public double TargetPts;
			public bool Manage;
			public bool Protected;
			public bool BreakEvenDone;
			public double Entry;
			public double RealizedAtEntry;
			public double AtrPts;
			public DateTime OpenedUtc;
		}

		[NinjaScriptProperty]
		[Display(Name = "Mostrar panel", GroupName = "Trader Assistant V2", Order = 0)]
		public bool MostrarPanel { get; set; }

		[NinjaScriptProperty]
		[Range(1, 100)]
		[Display(Name = "Periodo ATR", GroupName = "Estrategia", Order = 1)]
		public int PeriodoAtr { get; set; }

		[NinjaScriptProperty]
		[Range(0.5, 10)]
		[Display(Name = "Stop = ATR x", GroupName = "Estrategia", Order = 2)]
		public double MultiplicadorStop { get; set; }

		[NinjaScriptProperty]
		[Range(0.5, 10)]
		[Display(Name = "Objetivo (R)", GroupName = "Estrategia", Order = 3)]
		public double RiesgoBeneficio { get; set; }

		[NinjaScriptProperty]
		[Range(0.2, 5)]
		[Display(Name = "Break even a (R)", GroupName = "Estrategia", Order = 4)]
		public double BreakEvenEnR { get; set; }

		[NinjaScriptProperty]
		[Range(0.5, 10)]
		[Display(Name = "Trailing desde (R)", GroupName = "Estrategia", Order = 5)]
		public double TrailingDesdeR { get; set; }

		[NinjaScriptProperty]
		[Range(0.2, 5)]
		[Display(Name = "Distancia trailing (R)", GroupName = "Estrategia", Order = 6)]
		public double DistanciaTrailingR { get; set; }

		[NinjaScriptProperty]
		[Range(0, 100000)]
		[Display(Name = "ATR minimo en ticks (0 = sin filtro)", GroupName = "Filtros", Order = 7)]
		public int AtrMinimoTicks { get; set; }

		[NinjaScriptProperty]
		[Range(0, 100000)]
		[Display(Name = "ATR maximo en ticks (0 = sin filtro)", GroupName = "Filtros", Order = 8)]
		public int AtrMaximoTicks { get; set; }

		[NinjaScriptProperty]
		[Display(Name = "Avisar fuera de sesion (Londres/NY/Tokio)", GroupName = "Filtros", Order = 9)]
		public bool AvisarFueraDeSesion { get; set; }

		protected override void OnStateChange()
		{
			if (State == State.SetDefaults)
			{
				Name = "Trader Assistant V2";
				Description = "Panel de ejecucion con autorizacion y confirmacion por orden. No genera senales.";
				Calculate = Calculate.OnEachTick;
				IsOverlay = true;
				DisplayInDataBox = false;
				IsSuspendedWhileInactive = false;
				PaintPriceMarkers = false;
				MostrarPanel = true;
				PeriodoAtr = 14;
				MultiplicadorStop = 1.5;
				RiesgoBeneficio = 2;
				BreakEvenEnR = 1;
				TrailingDesdeR = 1.5;
				DistanciaTrailingR = 1;
				AtrMinimoTicks = 0;
				AtrMaximoTicks = 0;
				AvisarFueraDeSesion = true;
			}
			else if (State == State.Realtime)
			{
				authorized = false;
				if (ChartControl != null)
					ChartControl.Dispatcher.InvokeAsync(new Action(BuildPanel));
			}
			else if (State == State.Terminated)
			{
				if (ChartControl != null)
					ChartControl.Dispatcher.InvokeAsync(new Action(DestroyPanel));
			}
		}

		protected override void OnBarUpdate()
		{
			if (CurrentBar < 0) return;
			lastPrice = Close[0];
		}
		#endregion

		#region Barra 2 - Autorizacion
		private Button authButton;
		private TextBlock authLabel;

		private void ToggleAuthorization()
		{
			if (authorized)
			{
				authorized = false;
				RefreshAuthState();
				return;
			}
			string text = "Vas a AUTORIZAR a Trader Assistant V2 para preparar ordenes en la cuenta "
				+ (account == null ? "(sin cuenta)" : account.Name) + " sobre " + Instrument.FullName + ".\n\n"
				+ "Importante: aun con la autorizacion, CADA orden te pedira confirmar antes de enviarse. "
				+ "La autorizacion se pierde al recargar el indicador.";
			if (ShowDialogBox("Autorizar Trader Assistant V2", text, "Autorizar", "No autorizar"))
			{
				authorized = true;
				RefreshAuthState();
			}
		}

		private void RefreshAuthState()
		{
			if (authButton != null) authButton.Content = authorized ? "Autorizado (clic para revocar)" : "Autorizar";
			if (authButton != null) authButton.Background = authorized ? new SolidColorBrush(Color.FromRgb(21, 128, 61)) : new SolidColorBrush(Color.FromRgb(185, 28, 28));
			if (authLabel != null) authLabel.Text = authorized ? "Cada orden pedira tu confirmacion." : "Sin autorizacion: los botones estan bloqueados.";
			foreach (Button b in actionButtons) b.IsEnabled = authorized;
		}
		#endregion

		#region Barra 3 - Panel oscuro
		private readonly List<Button> actionButtons = new List<Button>();
		private TextBlock stateText;
		private TextBlock pnlText;
		private TextBlock qtyText;
		private Button accountButton;
		private Button tifButton;
		private Button strategyButton;
		private TextBlock statusText;
		private TextBlock clockText;
		private TextBlock planText;
		private TextBlock coachText;
		private static readonly Brush PanelBg = new SolidColorBrush(Color.FromRgb(30, 30, 33));
		private static readonly Brush CellBg = new SolidColorBrush(Color.FromRgb(52, 52, 56));
		private static readonly Brush LineBrush = new SolidColorBrush(Color.FromRgb(74, 74, 80));

		private void BuildPanel()
		{
			if (!MostrarPanel || ChartControl == null || panel != null) return;
			account = PickAccount();
			panel = new Grid { Width = 232, Margin = new Thickness(12, 12, 0, 0), HorizontalAlignment = HorizontalAlignment.Left, VerticalAlignment = VerticalAlignment.Top };
			Border card = new Border { Background = PanelBg, BorderBrush = LineBrush, BorderThickness = new Thickness(1), CornerRadius = new CornerRadius(8), Padding = new Thickness(8) };
			StackPanel stack = new StackPanel();

			Border header = new Border { Background = PanelBg, Padding = new Thickness(0, 0, 0, 6), Cursor = Cursors.SizeAll };
			header.MouseLeftButtonDown += DragPanel;
			StackPanel head = new StackPanel();
			head.Children.Add(new TextBlock { Text = "Trader Assistant V2 · " + Instrument.MasterInstrument.Name, Foreground = Brushes.White, FontWeight = FontWeights.Bold, FontSize = 13 });
			clockText = new TextBlock { Foreground = new SolidColorBrush(Color.FromRgb(161, 161, 170)), FontSize = 10.5, Margin = new Thickness(0, 2, 0, 0) };
			head.Children.Add(clockText);
			header.Child = head;
			stack.Children.Add(header);

			authButton = DarkButton("Autorizar", Color.FromRgb(185, 28, 28));
			authButton.Click += delegate { ToggleAuthorization(); };
			stack.Children.Add(authButton);
			authLabel = new TextBlock { Foreground = new SolidColorBrush(Color.FromRgb(161, 161, 170)), FontSize = 10, Margin = new Thickness(0, 3, 0, 6), TextWrapping = TextWrapping.Wrap };
			stack.Children.Add(authLabel);

			stack.Children.Add(PairRow(OrderButton("Buy Mkt", "BuyMkt"), OrderButton("Sell Mkt", "SellMkt")));
			stack.Children.Add(PairRow(OrderButton("Buy Ask", "BuyAsk"), OrderButton("Sell Ask", "SellAsk")));
			stack.Children.Add(PairRow(OrderButton("Buy Bid", "BuyBid"), OrderButton("Sell Bid", "SellBid")));
			stack.Children.Add(PairRow(OrderButton("Rev", "Rev"), OrderButton("Close", "Close")));

			stateText = new TextBlock { Text = "Flat", Foreground = Brushes.White, FontSize = 12, HorizontalAlignment = HorizontalAlignment.Center };
			pnlText = new TextBlock { Text = "$ 0.00", Foreground = Brushes.White, FontWeight = FontWeights.Bold, FontSize = 13, HorizontalAlignment = HorizontalAlignment.Center };
			Border pnlBox = new Border { Background = new SolidColorBrush(Color.FromRgb(20, 20, 22)), BorderBrush = LineBrush, BorderThickness = new Thickness(1), Padding = new Thickness(4), Margin = new Thickness(0, 6, 0, 6) };
			StackPanel pnlStack = new StackPanel();
			pnlStack.Children.Add(stateText);
			pnlStack.Children.Add(pnlText);
			pnlBox.Child = pnlStack;
			stack.Children.Add(pnlBox);

			stack.Children.Add(Caption("Instrumento"));
			stack.Children.Add(ReadOnlyCell(Instrument.FullName));
			accountButton = DarkButton(account == null ? "Sin cuenta" : account.Name, Color.FromRgb(52, 52, 56));
			accountButton.Click += delegate { CycleAccount(); };
			stack.Children.Add(Caption("Cuenta (clic para cambiar)"));
			stack.Children.Add(accountButton);
			tifButton = DarkButton(tifNames[tifIndex], Color.FromRgb(52, 52, 56));
			tifButton.Click += delegate { tifIndex = (tifIndex + 1) % tifNames.Length; tifButton.Content = tifNames[tifIndex]; };
			stack.Children.Add(Caption("TIF (clic para cambiar)"));
			stack.Children.Add(tifButton);

			Button minus = DarkButton("−", Color.FromRgb(52, 52, 56));
			Button plus = DarkButton("+", Color.FromRgb(52, 52, 56));
			qtyText = new TextBlock { Text = qty.ToString(CultureInfo.InvariantCulture), Foreground = Brushes.White, FontWeight = FontWeights.Bold, FontSize = 14, HorizontalAlignment = HorizontalAlignment.Center, VerticalAlignment = VerticalAlignment.Center };
			minus.Click += delegate { if (qty > 1) qty--; qtyText.Text = qty.ToString(CultureInfo.InvariantCulture); };
			plus.Click += delegate { if (qty < 500) qty++; qtyText.Text = qty.ToString(CultureInfo.InvariantCulture); };
			Grid qtyRow = new Grid { Margin = new Thickness(0, 2, 0, 0) };
			qtyRow.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(44) });
			qtyRow.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
			qtyRow.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(44) });
			Grid.SetColumn(minus, 0); Grid.SetColumn(qtyText, 1); Grid.SetColumn(plus, 2);
			qtyRow.Children.Add(minus); qtyRow.Children.Add(qtyText); qtyRow.Children.Add(plus);
			stack.Children.Add(Caption("Cantidad"));
			stack.Children.Add(qtyRow);

			strategyButton = DarkButton(strategyNames[strategyIndex], Color.FromRgb(52, 52, 56));
			strategyButton.Click += delegate { strategyIndex = (strategyIndex + 1) % strategyNames.Length; strategyButton.Content = strategyNames[strategyIndex]; RefreshPlanText(); };
			stack.Children.Add(Caption("Estrategia (clic para cambiar)"));
			stack.Children.Add(strategyButton);
			planText = new TextBlock { Foreground = new SolidColorBrush(Color.FromRgb(161, 161, 170)), FontSize = 10, Margin = new Thickness(0, 3, 0, 0), TextWrapping = TextWrapping.Wrap };
			stack.Children.Add(planText);

			stack.Children.Add(new Border { Height = 1, Background = LineBrush, Margin = new Thickness(0, 8, 0, 6) });
			coachText = new TextBlock { Foreground = new SolidColorBrush(Color.FromRgb(212, 212, 216)), FontSize = 10, TextWrapping = TextWrapping.Wrap };
			stack.Children.Add(coachText);
			Button applyTip = DarkButton("Aplicar sugerencia (con confirmacion)", Color.FromRgb(52, 52, 56));
			applyTip.Click += delegate { ApplySuggestion(); };
			applyTip.FontSize = 10;
			stack.Children.Add(applyTip);
			statusText = new TextBlock { Foreground = Brushes.White, FontSize = 10.5, Margin = new Thickness(0, 6, 0, 0), TextWrapping = TextWrapping.Wrap };
			stack.Children.Add(statusText);

			card.Child = new ScrollViewer { Content = stack, VerticalScrollBarVisibility = ScrollBarVisibility.Auto, MaxHeight = 720, Background = PanelBg };
			panel.Children.Add(card);
			UserControlCollection.Add(panel);
			RefreshAuthState();
			RefreshPlanText();
			RefreshCoach();
			timer = new DispatcherTimer { Interval = TimeSpan.FromMilliseconds(300) };
			timer.Tick += delegate { Tick(); };
			timer.Start();
			SetStatus("Pulsa Autorizar para habilitar las ordenes.");
		}

		private void DestroyPanel()
		{
			if (timer != null) timer.Stop();
			timer = null;
			if (panel != null)
			{
				UserControlCollection.Remove(panel);
				panel = null;
			}
			actionButtons.Clear();
		}

		private void DragPanel(object sender, MouseButtonEventArgs e)
		{
			if (panel == null || ChartControl == null) return;
			panel.CaptureMouse();
			Point start = e.GetPosition(ChartControl);
			Thickness origin = panel.Margin;
			MouseEventHandler move = null;
			MouseButtonEventHandler up = null;
			move = delegate(object s, MouseEventArgs ev)
			{
				Point now = ev.GetPosition(ChartControl);
				panel.Margin = new Thickness(origin.Left + now.X - start.X, origin.Top + now.Y - start.Y, 0, 0);
			};
			up = delegate
			{
				panel.ReleaseMouseCapture();
				ChartControl.MouseMove -= move;
				ChartControl.MouseLeftButtonUp -= up;
			};
			ChartControl.MouseMove += move;
			ChartControl.MouseLeftButtonUp += up;
		}

		private Button OrderButton(string text, string key)
		{
			Button b = DarkButton(text, Color.FromRgb(52, 52, 56));
			b.IsEnabled = false;
			b.Click += delegate { OnOrderClick(key); };
			actionButtons.Add(b);
			return b;
		}

		private static Button DarkButton(string text, Color bg)
		{
			return new Button
			{
				Content = text,
				Background = new SolidColorBrush(bg),
				Foreground = Brushes.White,
				BorderBrush = LineBrush,
				BorderThickness = new Thickness(1),
				Padding = new Thickness(6, 5, 6, 5),
				Margin = new Thickness(2),
				FontSize = 12,
				Cursor = Cursors.Hand,
				Template = BuildButtonTemplate()
			};
		}

		private static ControlTemplate BuildButtonTemplate()
		{
			ControlTemplate tpl = new ControlTemplate(typeof(Button));
			FrameworkElementFactory border = new FrameworkElementFactory(typeof(Border));
			border.Name = "BtnBorder";
			border.SetValue(Border.BackgroundProperty, new TemplateBindingExtension(Control.BackgroundProperty));
			border.SetValue(Border.BorderBrushProperty, new TemplateBindingExtension(Control.BorderBrushProperty));
			border.SetValue(Border.BorderThicknessProperty, new TemplateBindingExtension(Control.BorderThicknessProperty));
			border.SetValue(Border.CornerRadiusProperty, new CornerRadius(5));
			border.SetValue(Border.PaddingProperty, new TemplateBindingExtension(Control.PaddingProperty));
			FrameworkElementFactory cp = new FrameworkElementFactory(typeof(ContentPresenter));
			cp.SetValue(FrameworkElement.HorizontalAlignmentProperty, HorizontalAlignment.Center);
			cp.SetValue(FrameworkElement.VerticalAlignmentProperty, VerticalAlignment.Center);
			cp.SetValue(TextElement.ForegroundProperty, new TemplateBindingExtension(Control.ForegroundProperty));
			border.AppendChild(cp);
			tpl.VisualTree = border;
			Trigger hover = new Trigger { Property = UIElement.IsMouseOverProperty, Value = true };
			hover.Setters.Add(new Setter(UIElement.OpacityProperty, 0.85, "BtnBorder"));
			tpl.Triggers.Add(hover);
			Trigger pressed = new Trigger { Property = Button.IsPressedProperty, Value = true };
			pressed.Setters.Add(new Setter(UIElement.OpacityProperty, 0.7, "BtnBorder"));
			tpl.Triggers.Add(pressed);
			Trigger disabled = new Trigger { Property = UIElement.IsEnabledProperty, Value = false };
			disabled.Setters.Add(new Setter(UIElement.OpacityProperty, 0.4, "BtnBorder"));
			tpl.Triggers.Add(disabled);
			return tpl;
		}

		private static Grid PairRow(Button left, Button right)
		{
			Grid g = new Grid();
			g.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
			g.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
			Grid.SetColumn(left, 0);
			Grid.SetColumn(right, 1);
			g.Children.Add(left);
			g.Children.Add(right);
			return g;
		}

		private static TextBlock Caption(string text)
		{
			return new TextBlock { Text = text, Foreground = new SolidColorBrush(Color.FromRgb(161, 161, 170)), FontSize = 10, Margin = new Thickness(2, 6, 0, 1) };
		}

		private static Border ReadOnlyCell(string text)
		{
			return new Border
			{
				Background = new SolidColorBrush(Color.FromRgb(42, 42, 46)),
				BorderBrush = LineBrush,
				BorderThickness = new Thickness(1),
				CornerRadius = new CornerRadius(4),
				Margin = new Thickness(2),
				Padding = new Thickness(6, 4, 6, 4),
				Child = new TextBlock { Text = text, Foreground = new SolidColorBrush(Color.FromRgb(212, 212, 216)), FontSize = 11.5 }
			};
		}

		private void SetStatus(string text)
		{
			if (statusText != null) statusText.Text = text ?? "";
		}
		#endregion

		#region Barra 4 - Botones de ordenes
		private void OnOrderClick(string key)
		{
			try
			{
				if (!authorized) { SetStatus("Primero pulsa Autorizar."); return; }
				if (account == null) { SetStatus("No hay cuenta seleccionada."); return; }
				if (State != State.Realtime) { SetStatus("El grafico aun no esta en tiempo real."); return; }
				switch (key)
				{
					case "BuyMkt": Propose(OrderAction.Buy, OrderType.Market, 0); break;
					case "SellMkt": Propose(OrderAction.Sell, OrderType.Market, 0); break;
					case "BuyAsk": Propose(OrderAction.Buy, OrderType.Limit, Ask()); break;
					case "SellAsk": Propose(OrderAction.Sell, OrderType.Limit, Ask()); break;
					case "BuyBid": Propose(OrderAction.Buy, OrderType.Limit, Bid()); break;
					case "SellBid": Propose(OrderAction.Sell, OrderType.Limit, Bid()); break;
					case "Rev": ProposeReverse(); break;
					case "Close": ProposeClose(); break;
				}
			}
			catch (Exception ex)
			{
				SetStatus("Error: " + ex.Message);
			}
		}

		private double Ask()
		{
			double v = 0;
			try { v = GetCurrentAsk(); } catch (Exception) { v = 0; }
			return v > 0 ? v : lastPrice;
		}

		private double Bid()
		{
			double v = 0;
			try { v = GetCurrentBid(); } catch (Exception) { v = 0; }
			return v > 0 ? v : lastPrice;
		}

		private TimeInForce CurrentTif()
		{
			return tifIndex == 1 ? TimeInForce.Gtc : TimeInForce.Day;
		}

		private Position PositionOf(Account acc)
		{
			if (acc == null) return null;
			foreach (Position p in acc.Positions)
			{
				if (p.Instrument == null || p.MarketPosition == MarketPosition.Flat) continue;
				if (string.Equals(p.Instrument.FullName, Instrument.FullName, StringComparison.OrdinalIgnoreCase)) return p;
			}
			return null;
		}

		private static int Signed(Position p)
		{
			if (p == null) return 0;
			return p.MarketPosition == MarketPosition.Long ? p.Quantity : (p.MarketPosition == MarketPosition.Short ? -p.Quantity : 0);
		}

		private void Propose(OrderAction action, OrderType type, double limitPrice)
		{
			bool buy = action == OrderAction.Buy;
			int sign = buy ? 1 : -1;
			int current = Signed(PositionOf(account));
			if (current != 0 && Math.Sign(current) != sign)
			{
				SetStatus("Ya tienes posicion contraria. Usa Rev o Close.");
				return;
			}
			double refPrice = type == OrderType.Market ? (buy ? Ask() : Bid()) : limitPrice;
			if (refPrice <= 0) { SetStatus("Sin precio de mercado disponible."); return; }
			double atrPts = AtrPoints();
			double stopPts = 0, targetPts = 0;
			bool useStops = strategyIndex > 0;
			if (useStops)
			{
				if (atrPts <= 0) { SetStatus("El ATR aun no esta listo. Espera unas velas."); return; }
				stopPts = RoundPts(atrPts * MultiplicadorStop);
				targetPts = RoundPts(stopPts * RiesgoBeneficio);
			}
			List<string> warnings = Warnings(atrPts);
			double riskUsd = useStops ? stopPts * Instrument.MasterInstrument.PointValue * qty : 0;
			StringBuilder sb = new StringBuilder();
			sb.AppendLine((buy ? "COMPRAR " : "VENDER ") + qty + " " + Instrument.FullName);
			sb.AppendLine("Tipo: " + (type == OrderType.Market ? "Market (~" + refPrice.ToString("0.#####", CultureInfo.InvariantCulture) + ")" : "Limit @ " + refPrice.ToString("0.#####", CultureInfo.InvariantCulture)) + "   TIF: " + tifNames[tifIndex]);
			sb.AppendLine("Cuenta: " + account.Name);
			if (useStops)
			{
				double stopPrice = refPrice - sign * stopPts;
				double targetPrice = refPrice + sign * targetPts;
				sb.AppendLine("Stop: " + stopPrice.ToString("0.#####", CultureInfo.InvariantCulture) + " (" + stopPts.ToString("0.##", CultureInfo.InvariantCulture) + " pts)");
				sb.AppendLine("Objetivo: " + targetPrice.ToString("0.#####", CultureInfo.InvariantCulture) + " (" + targetPts.ToString("0.##", CultureInfo.InvariantCulture) + " pts)");
				sb.AppendLine("Riesgo aprox.: $" + riskUsd.ToString("0.00", CultureInfo.InvariantCulture));
				if (strategyIndex == 2) sb.AppendLine("Gestion: break even a " + BreakEvenEnR + "R, trailing desde " + TrailingDesdeR + "R.");
			}
			else
			{
				sb.AppendLine("SIN stop ni objetivo: la posicion quedara desprotegida.");
			}
			foreach (string w in warnings) sb.AppendLine("Aviso: " + w);
			if (!ShowDialogBox("Efectuar operacion", sb.ToString().TrimEnd(), "Confirmar", "Cancelar"))
			{
				SetStatus("Operacion cancelada por el usuario. No se envio ninguna orden.");
				return;
			}
			Order order = account.CreateOrder(Instrument, action, type, OrderEntry.Manual, CurrentTif(), qty, type == OrderType.Limit ? limitPrice : 0, 0, "", "TAV2-ENTRY", DateTime.MaxValue, null);
			account.Submit(new[] { order });
			plan = useStops
				? new TradePlan { AccountName = account.Name, Sign = sign, StopPts = stopPts, TargetPts = targetPts, Manage = strategyIndex == 2, AtrPts = atrPts, RealizedAtEntry = Realized(account) }
				: null;
			SetStatus("Orden enviada: " + (buy ? "Buy " : "Sell ") + qty + " (" + account.Name + ").");
		}

		private void ProposeClose()
		{
			Position p = PositionOf(account);
			int signed = Signed(p);
			List<Order> working = WorkingOrders(account);
			if (signed == 0 && working.Count == 0) { SetStatus("No hay posicion ni ordenes para cerrar."); return; }
			string text = "CERRAR TODO en " + account.Name + " (" + Instrument.FullName + ")\n"
				+ (signed == 0 ? "Sin posicion abierta." : "Posicion: " + signed + " contratos.") + "\nOrdenes en espera a cancelar: " + working.Count;
			if (!ShowDialogBox("Efectuar operacion", text, "Confirmar", "Cancelar")) { SetStatus("Cierre cancelado por el usuario."); return; }
			if (working.Count > 0) account.Cancel(working.ToArray());
			if (signed != 0) account.Flatten(new List<Instrument> { Instrument });
			plan = null;
			SetStatus("Cierre enviado.");
		}

		private void ProposeReverse()
		{
			Position p = PositionOf(account);
			int signed = Signed(p);
			if (signed == 0) { SetStatus("No hay posicion que revertir."); return; }
			OrderAction action = signed > 0 ? OrderAction.Sell : OrderAction.Buy;
			int total = Math.Abs(signed) * 2;
			string text = "REVERTIR posicion en " + account.Name + " (" + Instrument.FullName + ")\n"
				+ "Hoy: " + (signed > 0 ? "Largo " : "Corto ") + Math.Abs(signed) + "\nOrden: " + action + " " + total + " a mercado (queda " + (signed > 0 ? "Corto " : "Largo ") + Math.Abs(signed) + ").\n"
				+ "Las protecciones anteriores se cancelan y NO se crean nuevas.";
			if (!ShowDialogBox("Efectuar operacion", text, "Confirmar", "Cancelar")) { SetStatus("Reversa cancelada por el usuario."); return; }
			List<Order> working = WorkingOrders(account);
			if (working.Count > 0) account.Cancel(working.ToArray());
			Order order = account.CreateOrder(Instrument, action, OrderType.Market, OrderEntry.Manual, TimeInForce.Day, total, 0, 0, "", "TAV2-REV", DateTime.MaxValue, null);
			account.Submit(new[] { order });
			plan = null;
			SetStatus("Reversa enviada.");
		}

		private List<Order> WorkingOrders(Account acc)
		{
			List<Order> list = new List<Order>();
			if (acc == null) return list;
			foreach (Order o in acc.Orders)
			{
				if (o.Instrument == null || !string.Equals(o.Instrument.FullName, Instrument.FullName, StringComparison.OrdinalIgnoreCase)) continue;
				if (o.OrderState == OrderState.Working || o.OrderState == OrderState.Accepted || o.OrderState == OrderState.PartFilled || o.OrderState == OrderState.Submitted)
					list.Add(o);
			}
			return list;
		}

		private void CycleAccount()
		{
			List<Account> all = new List<Account>();
			foreach (Account a in Account.All) all.Add(a);
			if (all.Count == 0) return;
			if (Signed(PositionOf(account)) != 0 || WorkingOrders(account).Count > 0)
			{
				SetStatus("Cierra la posicion y las ordenes antes de cambiar de cuenta.");
				return;
			}
			int idx = account == null ? -1 : all.FindIndex(a => a.Name == account.Name);
			account = all[(idx + 1) % all.Count];
			accountButton.Content = account.Name;
			plan = null;
		}

		private Account PickAccount()
		{
			foreach (Account a in Account.All)
				if (string.Equals(a.Name, "Sim101", StringComparison.OrdinalIgnoreCase)) return a;
			foreach (Account a in Account.All) return a;
			return null;
		}
		#endregion

		#region Barra 5 - Ventana de confirmacion
		private bool ShowDialogBox(string title, string body, string okText, string cancelText)
		{
			Window win = new Window
			{
				Title = title,
				Width = 420,
				SizeToContent = SizeToContent.Height,
				ResizeMode = ResizeMode.NoResize,
				Topmost = true,
				Background = PanelBg,
				WindowStartupLocation = WindowStartupLocation.CenterScreen
			};
			try
			{
				Window owner = ChartControl == null ? null : Window.GetWindow(ChartControl);
				if (owner != null) { win.Owner = owner; win.WindowStartupLocation = WindowStartupLocation.CenterOwner; }
			}
			catch (Exception) { }
			StackPanel root = new StackPanel { Margin = new Thickness(16) };
			root.Children.Add(new TextBlock { Text = title, Foreground = Brushes.White, FontSize = 16, FontWeight = FontWeights.Bold, Margin = new Thickness(0, 0, 0, 10) });
			root.Children.Add(new TextBlock { Text = body, Foreground = new SolidColorBrush(Color.FromRgb(228, 228, 231)), FontSize = 12.5, TextWrapping = TextWrapping.Wrap, Margin = new Thickness(0, 0, 0, 14) });
			bool result = false;
			Button ok = DarkButton(okText, Color.FromRgb(21, 128, 61));
			Button cancel = DarkButton(cancelText, Color.FromRgb(185, 28, 28));
			ok.Click += delegate { result = true; win.Close(); };
			cancel.Click += delegate { result = false; win.Close(); };
			cancel.IsDefault = true;
			cancel.IsCancel = true;
			Grid row = PairRow(ok, cancel);
			root.Children.Add(row);
			win.Content = root;
			win.ShowDialog();
			return result;
		}
		#endregion

		#region Barra 6 - Estrategia ATR y sesion
		private double AtrPoints()
		{
			try
			{
				if (CurrentBar < PeriodoAtr + 1) return 0;
				return ATR(PeriodoAtr)[0];
			}
			catch (Exception) { return 0; }
		}

		private double RoundPts(double pts)
		{
			double tick = Instrument.MasterInstrument.TickSize;
			if (tick <= 0) return pts;
			double rounded = Math.Round(pts / tick) * tick;
			return Math.Max(rounded, tick);
		}

		private List<string> Warnings(double atrPts)
		{
			List<string> list = new List<string>();
			double tick = Instrument.MasterInstrument.TickSize;
			if (tick > 0 && atrPts > 0)
			{
				double atrTicks = atrPts / tick;
				if (AtrMinimoTicks > 0 && atrTicks < AtrMinimoTicks) list.Add("volatilidad baja (ATR " + atrTicks.ToString("0") + " ticks < " + AtrMinimoTicks + ").");
				if (AtrMaximoTicks > 0 && atrTicks > AtrMaximoTicks) list.Add("volatilidad alta (ATR " + atrTicks.ToString("0") + " ticks > " + AtrMaximoTicks + ").");
			}
			if (AvisarFueraDeSesion && !InAnyMajorSession(DateTime.UtcNow)) list.Add("fuera de las sesiones de Londres, Nueva York y Tokio.");
			return list;
		}

		private void RefreshPlanText()
		{
			if (planText == null) return;
			if (strategyIndex == 0) { planText.Text = "Sin stop ni objetivo automaticos."; return; }
			double atr = AtrPoints();
			string atrTxt = atr > 0 ? "ATR " + atr.ToString("0.##", CultureInfo.InvariantCulture) + " pts → stop " + RoundPts(atr * MultiplicadorStop).ToString("0.##", CultureInfo.InvariantCulture) + " pts, objetivo " + RoundPts(atr * MultiplicadorStop * RiesgoBeneficio).ToString("0.##", CultureInfo.InvariantCulture) + " pts." : "Esperando ATR...";
			planText.Text = atrTxt;
		}
		#endregion

		#region Barra 7 - Proteccion BE y trailing
		private void Tick()
		{
			try
			{
				RefreshClock();
				RefreshPositionBox();
				if (State != State.Realtime || account == null) return;
				ManagePlan();
			}
			catch (Exception ex)
			{
				SetStatus("Aviso: " + ex.Message);
			}
		}

		private void ManagePlan()
		{
			Position p = PositionOf(account);
			int signed = Signed(p);
			if (plan == null || plan.AccountName != account.Name) return;
			if (signed == 0)
			{
				if (plan.Protected) FinishPlan();
				return;
			}
			if (Math.Sign(signed) != plan.Sign) return;
			double avg = p.AveragePrice;
			if (!plan.Protected)
			{
				plan.Entry = avg;
				plan.OpenedUtc = DateTime.UtcNow;
				PlaceProtection(Math.Abs(signed), avg);
				return;
			}
			if (!plan.Manage) return;
			double market = plan.Sign > 0 ? Bid() : Ask();
			if (market <= 0) return;
			double fav = (market - avg) * plan.Sign;
			double tick = Instrument.MasterInstrument.TickSize;
			double desired = 0;
			if (fav >= plan.StopPts * TrailingDesdeR)
				desired = market - plan.Sign * plan.StopPts * DistanciaTrailingR;
			else if (fav >= plan.StopPts * BreakEvenEnR && !plan.BreakEvenDone)
				desired = avg + plan.Sign * tick;
			if (desired == 0) return;
			desired = Instrument.MasterInstrument.RoundToTickSize(desired);
			if ((DateTime.UtcNow - lastChangeUtc).TotalMilliseconds < 700) return;
			foreach (Order o in WorkingOrders(account))
			{
				if (o.Name != "TAV2-STOP" || o.OrderState != OrderState.Working) continue;
				bool improves = plan.Sign > 0 ? desired > o.StopPrice + tick * 0.5 : desired < o.StopPrice - tick * 0.5;
				if (!improves) continue;
				double validLimit = plan.Sign > 0 ? market - tick : market + tick;
				if (plan.Sign > 0 && desired > validLimit) continue;
				if (plan.Sign < 0 && desired < validLimit) continue;
				o.QuantityChanged = o.Quantity;
				o.StopPriceChanged = desired;
				o.LimitPriceChanged = 0;
				account.Change(new[] { o });
				lastChangeUtc = DateTime.UtcNow;
				if (desired * plan.Sign >= avg * plan.Sign) plan.BreakEvenDone = true;
				SetStatus("Stop movido a " + desired.ToString("0.#####", CultureInfo.InvariantCulture) + " (gestion autorizada).");
			}
		}

		private void PlaceProtection(int quantity, double avg)
		{
			double stopPrice = Instrument.MasterInstrument.RoundToTickSize(avg - plan.Sign * plan.StopPts);
			double targetPrice = Instrument.MasterInstrument.RoundToTickSize(avg + plan.Sign * plan.TargetPts);
			OrderAction exit = plan.Sign > 0 ? OrderAction.Sell : OrderAction.Buy;
			string oco = Guid.NewGuid().ToString("N");
			Order stop = account.CreateOrder(Instrument, exit, OrderType.StopMarket, OrderEntry.Manual, TimeInForce.Gtc, quantity, 0, stopPrice, oco, "TAV2-STOP", DateTime.MaxValue, null);
			Order target = account.CreateOrder(Instrument, exit, OrderType.Limit, OrderEntry.Manual, TimeInForce.Gtc, quantity, targetPrice, 0, oco, "TAV2-TARGET", DateTime.MaxValue, null);
			account.Submit(new[] { stop, target });
			plan.Protected = true;
			SetStatus("Proteccion colocada (la aprobaste en la ventana): stop " + stopPrice.ToString("0.#####", CultureInfo.InvariantCulture) + ", objetivo " + targetPrice.ToString("0.#####", CultureInfo.InvariantCulture) + ".");
		}

		private void FinishPlan()
		{
			TradePlan done = plan;
			plan = null;
			List<Order> left = WorkingOrders(account);
			if (left.Count > 0) account.Cancel(left.ToArray());
			double pnl = Realized(account) - done.RealizedAtEntry;
			WriteJournal(done, pnl);
			RefreshCoach();
			SetStatus("Operacion cerrada. P&L: $" + pnl.ToString("0.00", CultureInfo.InvariantCulture) + " (guardado en el diario).");
		}

		private double Realized(Account acc)
		{
			try { return acc.Get(AccountItem.RealizedProfitLoss, Currency.UsDollar); } catch (Exception) { return 0; }
		}

		private void RefreshPositionBox()
		{
			if (stateText == null || account == null) return;
			Position p = PositionOf(account);
			int signed = Signed(p);
			double unreal = 0;
			try { unreal = account.Get(AccountItem.UnrealizedProfitLoss, Currency.UsDollar); } catch (Exception) { unreal = 0; }
			if (signed == 0)
			{
				stateText.Text = "Flat";
				pnlText.Text = "$ " + unreal.ToString("0.00", CultureInfo.InvariantCulture);
			}
			else
			{
				stateText.Text = (signed > 0 ? "Long " : "Short ") + Math.Abs(signed) + " @ " + p.AveragePrice.ToString("0.#####", CultureInfo.InvariantCulture);
				pnlText.Text = (unreal >= 0 ? "+$ " : "-$ ") + Math.Abs(unreal).ToString("0.00", CultureInfo.InvariantCulture);
			}
			pnlText.Foreground = unreal > 0 ? new SolidColorBrush(Color.FromRgb(74, 222, 128)) : (unreal < 0 ? new SolidColorBrush(Color.FromRgb(248, 113, 113)) : Brushes.White);
		}
		#endregion

		#region Barra 8 - Reloj de mercados
		private int PeriodSeconds()
		{
			try
			{
				if (BarsPeriod == null || BarsPeriod.Value <= 0) return 0;
				if (BarsPeriod.BarsPeriodType == BarsPeriodType.Minute) return BarsPeriod.Value * 60;
				if (BarsPeriod.BarsPeriodType == BarsPeriodType.Second) return BarsPeriod.Value;
			}
			catch (Exception) { }
			return 0;
		}

		private static bool InSession(DateTime utc, string zoneId, int openMin, int closeMin)
		{
			try
			{
				TimeZoneInfo zone = TimeZoneInfo.FindSystemTimeZoneById(zoneId);
				DateTime local = TimeZoneInfo.ConvertTimeFromUtc(utc, zone);
				if (local.DayOfWeek == DayOfWeek.Saturday || local.DayOfWeek == DayOfWeek.Sunday) return false;
				int min = local.Hour * 60 + local.Minute;
				return min >= openMin && min < closeMin;
			}
			catch (Exception) { return true; }
		}

		private static bool InAnyMajorSession(DateTime utc)
		{
			return InSession(utc, "GMT Standard Time", 8 * 60, 16 * 60 + 30)
				|| InSession(utc, "Eastern Standard Time", 9 * 60 + 30, 16 * 60)
				|| InSession(utc, "Tokyo Standard Time", 9 * 60, 15 * 60 + 30);
		}

		private void RefreshClock()
		{
			if (clockText == null) return;
			int period = PeriodSeconds();
			string text = DateTime.Now.ToString("HH:mm:ss", CultureInfo.InvariantCulture);
			if (period > 0)
			{
				double sod = DateTime.Now.TimeOfDay.TotalSeconds;
				int rem = (int)Math.Max(0, Math.Floor(period - (sod % period)));
				text += "  ·  vela cierra en " + (rem / 60).ToString("00") + ":" + (rem % 60).ToString("00");
			}
			text += "  ·  " + (InAnyMajorSession(DateTime.UtcNow) ? "sesion activa" : "fuera de sesion");
			clockText.Text = text;
			if (planText != null && strategyIndex > 0 && plan == null) RefreshPlanText();
		}
		#endregion

		#region Barra 9 - Diario y aprendizaje
		private string JournalPath()
		{
			string dir = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.MyDocuments), "NinjaTrader 8", "TraderAssistantV2");
			if (!Directory.Exists(dir)) Directory.CreateDirectory(dir);
			return Path.Combine(dir, "journal.csv");
		}

		private void WriteJournal(TradePlan t, double pnl)
		{
			try
			{
				string path = JournalPath();
				bool header = !File.Exists(path);
				using (StreamWriter w = new StreamWriter(path, true, Encoding.UTF8))
				{
					if (header) w.WriteLine("utc,cuenta,instrumento,lado,entrada,stop_pts,objetivo_pts,atr_pts,hora_local,pnl");
					w.WriteLine(string.Join(",", new string[]
					{
						DateTime.UtcNow.ToString("o", CultureInfo.InvariantCulture), t.AccountName, Instrument.FullName.Replace(",", " "), t.Sign > 0 ? "LONG" : "SHORT",
						t.Entry.ToString("0.#####", CultureInfo.InvariantCulture), t.StopPts.ToString("0.##", CultureInfo.InvariantCulture), t.TargetPts.ToString("0.##", CultureInfo.InvariantCulture),
						t.AtrPts.ToString("0.##", CultureInfo.InvariantCulture), (t.OpenedUtc == DateTime.MinValue ? DateTime.Now : t.OpenedUtc.ToLocalTime()).Hour.ToString(CultureInfo.InvariantCulture), pnl.ToString("0.00", CultureInfo.InvariantCulture)
					}));
				}
			}
			catch (Exception ex)
			{
				SetStatus("No se pudo guardar el diario: " + ex.Message);
			}
		}

		private List<double[]> ReadJournal()
		{
			List<double[]> rows = new List<double[]>();
			try
			{
				string path = JournalPath();
				if (!File.Exists(path)) return rows;
				string[] lines = File.ReadAllLines(path);
				for (int i = Math.Max(1, lines.Length - 300); i < lines.Length; i++)
				{
					string[] c = lines[i].Split(',');
					if (c.Length < 10) continue;
					double hour, pnl;
					if (double.TryParse(c[8], NumberStyles.Float, CultureInfo.InvariantCulture, out hour) && double.TryParse(c[9], NumberStyles.Float, CultureInfo.InvariantCulture, out pnl))
						rows.Add(new double[] { hour, pnl });
				}
			}
			catch (Exception) { }
			return rows;
		}

		private string suggestionKey = "";

		private void RefreshCoach()
		{
			if (coachText == null) return;
			suggestionKey = "";
			List<double[]> rows = ReadJournal();
			if (rows.Count < 5) { coachText.Text = "Diario: " + rows.Count + " operaciones. Con 5 o mas veras estadisticas y sugerencias (tu decides si las aplicas)."; return; }
			int wins = rows.Count(r => r[1] > 0);
			double total = rows.Sum(r => r[1]);
			var byHour = rows.GroupBy(r => (int)r[0]).Select(g => new { Hour = g.Key, Pnl = g.Sum(x => x[1]), N = g.Count() }).Where(g => g.N >= 2).ToList();
			string best = byHour.Count > 0 ? byHour.OrderByDescending(g => g.Pnl).First().Hour + "h" : "-";
			string worst = byHour.Count > 0 ? byHour.OrderBy(g => g.Pnl).First().Hour + "h" : "-";
			double winRate = 100.0 * wins / rows.Count;
			string tip = "Sin sugerencias.";
			if (rows.Count >= 10 && winRate < 35) { suggestionKey = "wider"; tip = "Muchos stops: sugiero subir Stop = ATR x en 0.25."; }
			else if (rows.Count >= 10 && winRate > 65 && total > 0) { suggestionKey = "target"; tip = "Buen ritmo: sugiero subir el objetivo en 0.25R."; }
			coachText.Text = "Diario: " + rows.Count + " ops · aciertos " + winRate.ToString("0") + "% · P&L $" + total.ToString("0.00", CultureInfo.InvariantCulture) + "\nMejor hora " + best + " · peor hora " + worst + "\n" + tip;
		}

		private void ApplySuggestion()
		{
			if (suggestionKey == "") { SetStatus("No hay sugerencia que aplicar."); return; }
			string text = suggestionKey == "wider"
				? "Subir 'Stop = ATR x' de " + MultiplicadorStop.ToString("0.##", CultureInfo.InvariantCulture) + " a " + (MultiplicadorStop + 0.25).ToString("0.##", CultureInfo.InvariantCulture) + "."
				: "Subir 'Objetivo (R)' de " + RiesgoBeneficio.ToString("0.##", CultureInfo.InvariantCulture) + " a " + (RiesgoBeneficio + 0.25).ToString("0.##", CultureInfo.InvariantCulture) + ".";
			if (!ShowDialogBox("Aplicar sugerencia", text + "\nSolo afecta a operaciones futuras y a esta sesion del indicador.", "Aplicar", "Cancelar")) return;
			if (suggestionKey == "wider") MultiplicadorStop += 0.25; else RiesgoBeneficio += 0.25;
			RefreshPlanText();
			RefreshCoach();
			SetStatus("Sugerencia aplicada.");
		}
		#endregion
	}
}

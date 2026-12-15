// Risk Control Cash para NinjaTrader 8.
// Copia este archivo en Documentos\NinjaTrader 8\bin\Custom\Indicators\TraderAssistant.cs
// y compila con F5. Prueba primero en simulación.
// RequireLicense está en false: el panel opera al compilar. La barra de licencia del manual
// aparece si pones esa propiedad en true.
#region Using declarations
using System;
using System.Collections.Generic;
using System.ComponentModel;
using System.ComponentModel.DataAnnotations;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Security.Cryptography;
using System.Text;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Documents;
using System.Windows.Input;
using System.Windows.Media;
using System.Windows.Threading;
using System.Xml.Serialization;
using NinjaTrader.Cbi;
using NinjaTrader.Gui;
using NinjaTrader.Gui.Chart;
using NinjaTrader.Gui.Tools;
using NinjaTrader.NinjaScript;
using NinjaTrader.NinjaScript.DrawingTools;
using NinjaTrader.Data;
using NinjaTrader.Core;
#endregion

public enum RccLevelUnit { Puntos, RR }
public enum RccCopySize { Igual, RiesgoPropio, AsignacionManual }
public enum RccCopyStop { Local, Replicada }

namespace NinjaTrader.NinjaScript.Indicators
{
	public class TraderAssistant : Indicator
	{
		private const string OrderPrefix = "RCC";
		private const string LineTagBe = "RCC-LINE-BE";
		private const string LineTagTrail = "RCC-LINE-TRAIL";
		private const string LineTagStop = "RCC-LINE-STOP";
		private static readonly object Managers = new object();
		private static readonly Dictionary<string, TraderAssistant> ManagerByInstrument = new Dictionary<string, TraderAssistant>();
		private static readonly Dictionary<string, HashSet<string>> SavedAccountsByInstrument = new Dictionary<string, HashSet<string>>();
		private static readonly SolidColorBrush ChartBeBrush = FreezeBrush(Color.FromRgb(2, 132, 199));
		private static readonly SolidColorBrush ChartTrailBrush = FreezeBrush(Color.FromRgb(217, 119, 6));
		private static readonly SolidColorBrush ChartStopBrush = FreezeBrush(Color.FromRgb(185, 28, 28));

		private bool isManager;
		private bool subscribed;
		private bool targetRejected;
		private bool closeOnLockUsed;
		private bool isBuildingPanel;
		private bool hasSavedAccounts;
		private double savedPanelLeft = 12;
		private double savedPanelTop = 12;
		private int masterPeak;
		private double lastMasterStop;
		private double lastMasterTarget;
		private double lastPrice;
		private double userStopPoints = 40;
		private double placedStopPoints = 40;
		private string statusText = "";
		private DateTime lockUntil = DateTime.MinValue;
		private DateTime lastTickWatchUtc = DateTime.MinValue;
		private DispatcherTimer timer;
		private TextBlock clockHeadline;
		private TextBlock clockMarkets;
		private Grid panel;
		private TextBlock redBar;
		private TextBlock projectionText;
		private TextBlock positionText;
		private TextBlock accountText;
		private TextBlock stopMgmtStatusText;
		private TextBlock statusLine;
		private TextBlock pendingCount;
		private StackPanel accountList;
		private TextBox qtyBox;
		private TextBox riskBox;
		private TextBox stopBox;
		private TextBox rrBox;
		private TextBox distanceBox;
		private TextBox resetBox;
		private TextBox lossBox;
		private TextBox goalBox;
		private TextBox maxOrderBox;
		private TextBox maxPosBox;
		private TextBox beTriggerBox;
		private TextBox beOffsetBox;
		private TextBox trailStartBox;
		private TextBox trailDistBox;
		private TextBox trailStepBox;
		private Button buyButton;
		private Button sellButton;
		private Button sizeModeButton;
		private Button targetButton;
		private Button beButton;
		private Button trailButton;
		private Button limitsButton;
		private Button closeModeButton;
		private Button pendingModeButton;
		private Border activeDropdown;
		private Button activeDropButton;
		private bool sizeByRisk;
		private bool targetOn = true;
		private bool beOn = true;
		private bool trailOn = true;
		private bool limitsOn = true;
		private bool flattenOnLock;
		private bool pendingByPrice;
		private readonly Dictionary<string, string> loadedText = new Dictionary<string, string>();
		private readonly HashSet<string> savedAccountNames = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
		private readonly HashSet<string> beDoneAccounts = new HashSet<string>();
		private readonly HashSet<string> levelDone = new HashSet<string>();
		private readonly HashSet<string> followerDone = new HashSet<string>();
		private readonly Dictionary<string, int> riskTargets = new Dictionary<string, int>();
		private readonly Dictionary<string, DateTime> lastStopChangeUtc = new Dictionary<string, DateTime>();
		private readonly Dictionary<string, double> lastPositionEntry = new Dictionary<string, double>();
		private readonly Dictionary<string, int> lastPositionSign = new Dictionary<string, int>();
		private readonly object stopParamLock = new object();
		private double cachedBeTrigger = 10;
		private double cachedBeOffset = 1;
		private double cachedTrailStart = 14;
		private double cachedTrailDist = 10;
		private double cachedTrailStep = 1;
		private string primaryAccountName = "";

		protected override void OnStateChange()
		{
			if (State == State.SetDefaults)
			{
				Name = "Trader Assistant";
				Description = "Panel de ejecución y control de riesgo. No genera señales.";
				Calculate = Calculate.OnEachTick;
				IsOverlay = true;
				DisplayInDataBox = false;
				IsSuspendedWhileInactive = false;
				PaintPriceMarkers = false;
				MostrarPanel = true;
				EscalonForex = 1000;
				MargenPorContrato = 0;
				AtajosTeclado = false;
				VolverAInicio = false;
				ContratosSalidaParcial = 0;
				ActivarNiveles = false;
				MedirNiveles = RccLevelUnit.RR;
				DejarUnoCorriendo = true;
				StopAEntradaTrasNivel1 = true;
				Nivel1Disparo = 1;
				Nivel1Contratos = 0;
				Nivel2Disparo = 2;
				Nivel2Contratos = 0;
				Nivel3Disparo = 3;
				Nivel3Contratos = 0;
				ActivarCopytrading = false;
				CuentaMaestra = "";
				TamanoSeguidoras = RccCopySize.Igual;
				AsignacionManual = "";
				StopSeguidoras = RccCopyStop.Local;
				TopeSeguidora = 0;
				SeguirReducciones = true;
				StopLimitadoPorDia = true;
				StopMinimoAceptable = 0;
				RequireLicense = false;
			}
			else if (State == State.Realtime)
			{
				ClaimManager();
				EnsureFolder();
				if (VolverAInicio) DeleteSettings();
				LoadSettings();
				Subscribe();
				if (ChartControl != null)
					ChartControl.Dispatcher.InvokeAsync(new Action(BuildPanel));
			}
			else if (State == State.Terminated)
			{
				ReleaseManager();
				Unsubscribe();
				if (ChartControl != null)
					ChartControl.Dispatcher.InvokeAsync(new Action(DestroyPanel));
			}
		}

		protected override void OnBarUpdate()
		{
			if (CurrentBar < 0) return;
			lastPrice = Close[0];
			if (State != State.Realtime || !isManager) return;
			DateTime now = DateTime.UtcNow;
			if ((now - lastTickWatchUtc).TotalMilliseconds >= 150)
			{
				lastTickWatchUtc = now;
				if (ChartControl != null && panel != null)
					ChartControl.Dispatcher.InvokeAsync(new Action(WatchProtectionFast));
				UpdateChartStopLines();
			}
		}

		#region Barra 1 - Licencia
		private string HardwareId()
		{
			string machine = Environment.MachineName ?? "";
			string user = Environment.UserName ?? "";
			string guid = "";
			try
			{
				guid = Microsoft.Win32.Registry.GetValue(@"HKEY_LOCAL_MACHINE\SOFTWARE\Microsoft\Cryptography", "MachineGuid", "") as string ?? "";
			}
			catch (Exception)
			{
				guid = "";
			}
			using (SHA256 sha = SHA256.Create())
			{
				byte[] hash = sha.ComputeHash(Encoding.UTF8.GetBytes(machine + "|" + user + "|" + guid));
				return BitConverter.ToString(hash).Replace("-", "").Substring(0, 16);
			}
		}

		private bool LicenseAllowsOrders(out string reason)
		{
			reason = "";
			if (!RequireLicense) return true;
			string hwid = HardwareId();
			string path = Path.Combine(DataFolder(), "license.ini");
			if (!File.Exists(path))
			{
				reason = "Sin licencia global. Ingresa clave en TraderAssistant\\license.ini para HWID: " + hwid;
				return false;
			}
			string key = "";
			foreach (string line in File.ReadAllLines(path))
			{
				if (line.StartsWith("LicenseKey=", StringComparison.Ordinal))
					key = line.Substring("LicenseKey=".Length).Trim();
			}
			int dash = key.IndexOf('-');
			if (dash != 8 || key.Length < 10)
			{
				reason = "Formato de licencia incorrecto en license.ini. Tu HWID es: " + hwid;
				return false;
			}
			string datePart = key.Substring(0, 8);
			DateTime expiry;
			if (!DateTime.TryParseExact(datePart, "yyyyMMdd", CultureInfo.InvariantCulture, DateTimeStyles.None, out expiry))
			{
				reason = "Error en la lectura de la fecha de licencia.";
				return false;
			}
			string expected;
			using (SHA256 sha = SHA256.Create())
			{
				byte[] hash = sha.ComputeHash(Encoding.UTF8.GetBytes(hwid + "|" + datePart + "|risk-control-cash"));
				expected = BitConverter.ToString(hash).Replace("-", "");
			}
			if (!string.Equals(key.Substring(9), expected, StringComparison.Ordinal))
			{
				reason = "Licencia adulterada o para otra máquina. Tu HWID es: " + hwid;
				return false;
			}
			if (DateTime.Now.Date > expiry.Date)
			{
				reason = "Licencia expirada el " + expiry.ToString("dd/MM/yyyy", CultureInfo.InvariantCulture);
				return false;
			}
			return true;
		}
		#endregion

		#region Barra 2 - Panel
		private void BuildPanel()
		{
			if (!MostrarPanel || ChartControl == null || panel != null) return;
			isBuildingPanel = true;
			try
			{
				double left = savedPanelLeft >= 0 ? savedPanelLeft : 12;
				double top = savedPanelTop >= 0 ? savedPanelTop : 12;
				panel = new Grid { Width = 376, Margin = new Thickness(left, top, 0, 0), HorizontalAlignment = HorizontalAlignment.Left, VerticalAlignment = VerticalAlignment.Top };
				Border card = new Border
				{
					Background = Brushes.White,
					BorderBrush = new SolidColorBrush(Color.FromRgb(212, 212, 216)),
					BorderThickness = new Thickness(1.5),
					CornerRadius = new CornerRadius(12),
					Padding = new Thickness(14)
				};
				ApplyLightTheme(card);
				StackPanel stack = new StackPanel { Background = Brushes.White };
				Border header = new Border
				{
					Background = Brushes.White,
					BorderBrush = new SolidColorBrush(Color.FromRgb(228, 228, 231)),
					BorderThickness = new Thickness(0, 0, 0, 1),
					Padding = new Thickness(0, 0, 0, 8),
					Margin = new Thickness(0, 0, 0, 10),
					Cursor = Cursors.SizeAll
				};
				header.MouseLeftButtonDown += DragTitle;
				StackPanel headerStack = new StackPanel();
				TextBlock title = new TextBlock { Text = "Trader Assistant  ·  " + Instrument.MasterInstrument.Name, Foreground = Brushes.Black, FontSize = 15, FontWeight = FontWeights.Bold };
				TextBlock subtitle = new TextBlock { Text = "Arrastra aqui para mover el panel", Foreground = new SolidColorBrush(Color.FromRgb(63, 63, 70)), FontSize = 10.5, Margin = new Thickness(0, 2, 0, 0) };
				headerStack.Children.Add(title);
				headerStack.Children.Add(subtitle);
				header.Child = headerStack;
				stack.Children.Add(header);
				clockHeadline = new TextBlock { Foreground = Brushes.Black, FontFamily = new FontFamily("Consolas"), FontWeight = FontWeights.SemiBold, FontSize = 12, Margin = new Thickness(0, 0, 0, 6), TextWrapping = TextWrapping.Wrap };
				clockMarkets = new TextBlock { Foreground = Brushes.Black, FontFamily = new FontFamily("Consolas"), FontSize = 11, Margin = new Thickness(2, 4, 2, 4), TextWrapping = TextWrapping.Wrap };
				stack.Children.Add(clockHeadline);
				stack.Children.Add(Section("Reloj de mercados", clockMarkets, false));
				RefreshClock();
				redBar = new TextBlock { Foreground = Brushes.White, Background = new SolidColorBrush(Color.FromRgb(185, 28, 28)), Padding = new Thickness(10, 7, 10, 7), FontWeight = FontWeights.SemiBold, TextWrapping = TextWrapping.Wrap, Margin = new Thickness(0, 0, 0, 8), Visibility = Visibility.Collapsed };
				stack.Children.Add(redBar);
				accountList = new StackPanel { Margin = new Thickness(2, 4, 2, 4) };
				stack.Children.Add(Section("Cuentas", accountList, false));
				RebuildAccounts();
				buyButton = ActionButton("Comprar", Color.FromRgb(21, 128, 61));
				sellButton = ActionButton("Vender", Color.FromRgb(185, 28, 28));
				buyButton.Click += delegate { SubmitEntry(OrderAction.Buy); };
				sellButton.Click += delegate { SubmitEntry(OrderAction.Sell); };
				stack.Children.Add(Row(buyButton, sellButton));
				Button flat = SmallButton("Cerrar todo");
				Button toEntry = SmallButton("A entrada");
				Button cancelWait = SmallButton("Anular espera");
				flat.Click += delegate { FlattenSelected(); };
				toEntry.Click += delegate { MoveStopsToEntry(); };
				cancelWait.Click += delegate { CancelPending(); };
				stack.Children.Add(Row(flat, toEntry, cancelWait));
				sizeModeButton = ToggleButton("Modo: Cantidad fija");
				sizeModeButton.Click += delegate { sizeByRisk = !sizeByRisk; sizeModeButton.Content = sizeByRisk ? "Modo: Riesgo por porcentaje" : "Modo: Cantidad fija"; SaveSettings(); RefreshProjection(); };
				stack.Children.Add(sizeModeButton);
				qtyBox = NumBox("1", false, false);
				riskBox = NumBox("0.50", true, false);
				stopBox = NumBox("40", false, false);
				rrBox = NumBox("2.00", true, false);
				stack.Children.Add(Row(
					FieldWithDropdown("Cantidad", qtyBox, "1", "2", "3", "4", "5", "10", "15", "20"),
					FieldWithDropdown("Riesgo %", riskBox, "0.25", "0.50", "0.75", "1.00", "1.50", "2.00", "3.00")));
				stack.Children.Add(Row(
					FieldWithDropdown("Stop (puntos)", stopBox, "5", "10", "15", "20", "30", "40", "50", "60", "80", "100"),
					FieldWithDropdown("Objetivo R:R", rrBox, "1.00", "1.50", "2.00", "2.50", "3.00", "4.00", "5.00")));
				targetButton = ToggleButton("Objetivo activo");
				targetButton.Click += delegate { targetOn = !targetOn; targetButton.Content = targetOn ? "Objetivo activo" : "Sin objetivo"; SaveSettings(); RefreshProjection(); };
				stack.Children.Add(targetButton);
				projectionText = new TextBlock { Foreground = Brushes.Black, FontSize = 12.5, FontWeight = FontWeights.SemiBold, TextWrapping = TextWrapping.Wrap };
				stack.Children.Add(InfoBox(projectionText, Color.FromRgb(244, 244, 245)));
				pendingModeButton = ToggleButton("Distancia en puntos");
				pendingModeButton.Click += delegate { pendingByPrice = !pendingByPrice; pendingModeButton.Content = pendingByPrice ? "Precio exacto" : "Distancia en puntos"; SaveSettings(); };
				distanceBox = NumBox("40", true, false);
				stack.Children.Add(Section("Ordenes en espera", StackOf(pendingModeButton, FieldWithDropdown("Distancia / Precio", distanceBox, "10", "20", "30", "40", "50", "75", "100")), false));
				Button buyStop = SmallButton("Compra stop");
				Button sellStop = SmallButton("Venta stop");
				Button buyLimit = SmallButton("Compra limite");
				Button sellLimit = SmallButton("Venta limite");
				buyStop.Click += delegate { SubmitPending(OrderAction.Buy, OrderType.StopMarket); };
				sellStop.Click += delegate { SubmitPending(OrderAction.Sell, OrderType.StopMarket); };
				buyLimit.Click += delegate { SubmitPending(OrderAction.Buy, OrderType.Limit); };
				sellLimit.Click += delegate { SubmitPending(OrderAction.Sell, OrderType.Limit); };
				stack.Children.Add(Row(buyStop, sellStop));
				stack.Children.Add(Row(buyLimit, sellLimit));
				pendingCount = new TextBlock { Foreground = Brushes.Black, FontSize = 12, Margin = new Thickness(0, 0, 0, 3), Text = "Sin ordenes en espera" };
				positionText = new TextBlock { Foreground = Brushes.Black, FontSize = 12.5, FontWeight = FontWeights.Bold, Margin = new Thickness(0, 0, 0, 3), Text = "Sin posicion abierta" };
				accountText = new TextBlock { Foreground = Brushes.Black, FontSize = 12, FontWeight = FontWeights.SemiBold };
				stack.Children.Add(InfoBox(StackOf(pendingCount, positionText, accountText), Color.FromRgb(250, 250, 250)));
				beButton = ToggleButton("Break even automatico");
				trailButton = ToggleButton("Trailing automatico");
				beButton.Click += delegate
				{
					beOn = !beOn;
					beButton.Content = beOn ? "Break even automatico" : "Break even apagado";
					SaveSettings();
					SyncStopParams();
					WatchProtection();
					ScheduleChartLines();
				};
				trailButton.Click += delegate
				{
					trailOn = !trailOn;
					trailButton.Content = trailOn ? "Trailing automatico" : "Trailing apagado";
					SaveSettings();
					SyncStopParams();
					WatchProtection();
					ScheduleChartLines();
				};
				beTriggerBox = NumBox("10", true, false);
				beOffsetBox = NumBox("1", true, false);
				trailStartBox = NumBox("14", true, false);
				trailDistBox = NumBox("10", true, false);
				trailStepBox = NumBox("1", true, false);
				stopMgmtStatusText = new TextBlock { Foreground = Brushes.Black, FontSize = 11.5, FontWeight = FontWeights.SemiBold, TextWrapping = TextWrapping.Wrap, Text = "BE y Trailing armados. Se aplican al grafico en vivo." };
				stack.Children.Add(Section("Gestion automatica del stop", StackOf(
					InfoBox(stopMgmtStatusText, Color.FromRgb(244, 244, 245)),
					beButton,
					Row(
						FieldWithDropdown("Mueve a los (pts)", beTriggerBox, "5", "8", "10", "12", "14", "15", "20", "30"),
						FieldWithDropdown("Deja stop en (+pts)", beOffsetBox, "0", "0.5", "1", "2", "3", "5", "10")),
					trailButton,
					Row(
						FieldWithDropdown("Arranca (pts)", trailStartBox, "8", "10", "12", "14", "15", "20", "30", "40"),
						FieldWithDropdown("Distancia (pts)", trailDistBox, "5", "8", "10", "12", "15", "20", "30")),
					FieldWithDropdown("Paso minimo (pts)", trailStepBox, "0.5", "1", "2", "3", "5", "10")), false));
				limitsButton = ToggleButton("Limites activos");
				closeModeButton = ToggleButton("Solo bloquea");
				limitsButton.Click += delegate { limitsOn = !limitsOn; limitsButton.Content = limitsOn ? "Limites activos" : "Limites apagados"; SaveSettings(); };
				closeModeButton.Click += delegate { flattenOnLock = !flattenOnLock; closeModeButton.Content = flattenOnLock ? "Cierra todo al saltar" : "Solo bloquea"; SaveSettings(); };
				lossBox = NumBox("500", true, false);
				goalBox = NumBox("0", true, false);
				maxOrderBox = NumBox("5", false, false);
				maxPosBox = NumBox("10", false, false);
				resetBox = NumBox("09:30", false, true);
				stack.Children.Add(Section("Limites del dia", StackOf(
					limitsButton,
					Row(
						FieldWithDropdown("Perdida max ($)", lossBox, "100", "200", "300", "500", "750", "1000", "1500", "2000"),
						FieldWithDropdown("Objetivo dia ($)", goalBox, "0", "250", "500", "750", "1000", "1500", "2000")),
					Row(
						FieldWithDropdown("Max por orden", maxOrderBox, "1", "2", "3", "5", "10", "15", "20"),
						FieldWithDropdown("Max en posicion", maxPosBox, "1", "2", "5", "10", "15", "20", "30")),
					closeModeButton,
					FieldWithDropdown("Hora reinicio (HH:mm)", resetBox, "08:30", "09:30", "10:00", "16:00", "17:00", "18:00")), false));
				Button export = SmallButton("Exportar el diario a CSV");
				export.Click += delegate { ExportJournal(); };
				stack.Children.Add(export);
				statusLine = new TextBlock { Foreground = Brushes.Black, TextWrapping = TextWrapping.Wrap, Margin = new Thickness(0, 4, 0, 2), FontSize = 11.5 };
				stack.Children.Add(statusLine);
				card.Child = new ScrollViewer { Content = stack, Background = Brushes.White, BorderThickness = new Thickness(0), MaxHeight = 740, VerticalScrollBarVisibility = ScrollBarVisibility.Auto };
				panel.Children.Add(card);
				UserControlCollection.Add(panel);
				timer = new DispatcherTimer { Interval = TimeSpan.FromMilliseconds(250) };
				timer.Tick += delegate { Watch(); };
				timer.Start();
				ApplyLoadedBoxes();
				SyncStopParams();
				SetStatus(isManager ? "Listo para operar." : "Indicador duplicado: otra instancia gestiona " + Instrument.MasterInstrument.Name + ".");
			}
			finally
			{
				isBuildingPanel = false;
			}
			Watch();
		}

		private void DestroyPanel()
		{
			if (timer != null) timer.Stop();
			if (panel != null && accountList != null && accountList.Children.Count > 0)
			{
				CaptureSelectedAccounts();
				SaveSettings();
			}
			activeDropdown = null;
			activeDropButton = null;
			if (panel != null)
			{
				UserControlCollection.Remove(panel);
				panel = null;
			}
		}

		private void DragTitle(object sender, MouseButtonEventArgs e)
		{
			if (panel == null) return;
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
				SaveSettings();
			};
			ChartControl.MouseMove += move;
			ChartControl.MouseLeftButtonUp += up;
		}
		#endregion

		#region Barra 3 - Tamano
		private RccSizeResult ComputeSize(Account account, int openQty)
		{
			ReadBoxes();
			double point = Instrument.MasterInstrument.PointValue;
			bool forex = Instrument.MasterInstrument.InstrumentType == InstrumentType.Forex;
			double buying = 0;
			try { buying = account.Get(AccountItem.BuyingPower, Currency.UsDollar); } catch (Exception) { buying = 0; }
			double balance = 0;
			try { balance = account.Get(AccountItem.CashValue, Currency.UsDollar); } catch (Exception) { balance = 0; }
			return RccMath.Size(new RccSizeInput
			{
				Mode = sizeByRisk ? "risk" : "fixed",
				Qty = ParseInt(qtyBox, 1),
				Balance = balance,
				RiskPct = ParseDouble(riskBox, 0.5),
				StopPoints = ParseInt(stopBox, 40),
				PointValue = point,
				Rr = ParseDouble(rrBox, 2),
				Target = targetOn,
				Limits = limitsOn,
				MaxPerOrder = ParseInt(maxOrderBox, 5),
				MaxPosition = ParseInt(maxPosBox, 10),
				OpenQty = openQty,
				Forex = forex,
				ForexStep = EscalonForex,
				MarginPerContract = MargenPorContrato,
				BuyingPower = buying,
				CapStop = StopLimitadoPorDia,
				MaxLoss = ParseDouble(lossBox, 500),
				MinStop = StopMinimoAceptable,
				DayPnl = DayPnl(account)
			});
		}
		#endregion

		#region Barra 4 - Ordenes
		private void SubmitEntry(OrderAction action)
		{
			if (!isManager) { SetStatus("Indicador duplicado: otra instancia gestiona " + Instrument.MasterInstrument.Name + "."); return; }
			string licenseReason;
			if (!LicenseAllowsOrders(out licenseReason)) { SetStatus(licenseReason); return; }
			if (IsLocked()) { SetStatus("Operativa bloqueada por el límite del día."); return; }
			List<Account> accounts = OrderAccounts();
			if (accounts.Count == 0) { SetStatus(ActivarCopytrading ? "La cuenta maestra no está disponible." : "Marca al menos una cuenta."); return; }
			foreach (Account account in accounts)
			{
				Position position = FindPosition(account);
				int signed = SignedQty(position);
				int open = Math.Abs(signed);
				bool adding = signed == 0 || (signed > 0 && action == OrderAction.Buy) || (signed < 0 && action == OrderAction.Sell);
				int qty;
				if (!adding)
				{
					qty = ContratosSalidaParcial > 0 ? ContratosSalidaParcial : Math.Max(1, ParseInt(qtyBox, 1));
					if (qty >= open)
					{
						FlattenAccount(account);
						SetStatus("Cierre total: pediste " + qty + " contrato(s) y quedaban " + open + ".");
						continue;
					}
					SubmitMarket(account, action, qty, "RCC-EXIT");
					SetStatus("Salida parcial de " + qty + " contratos. Quedan " + (open - qty) + ", stop y objetivo ajustados.");
					continue;
				}
				RccSizeResult size = ComputeSize(account, open);
				if (size.Blocked || size.Contracts < 1) { SetStatus(size.Reason); continue; }
				userStopPoints = ParseInt(stopBox, 40);
				placedStopPoints = size.StopPointsUsed;
				SubmitMarket(account, action, size.Contracts, "RCC-ENTRY");
				if (size.Notes.Count > 0) SetStatus(size.Notes[size.Notes.Count - 1]);
			}
		}

		private void SubmitPending(OrderAction action, OrderType type)
		{
			if (!isManager) { SetStatus("Indicador duplicado: otra instancia gestiona " + Instrument.MasterInstrument.Name + "."); return; }
			string licenseReason;
			if (!LicenseAllowsOrders(out licenseReason)) { SetStatus(licenseReason); return; }
			if (IsLocked()) { SetStatus("Operativa bloqueada por el límite del día."); return; }
			double market = CurrentMarketPrice();
			if (market <= 0) { SetStatus("Todavía no hay precio para este instrumento."); return; }
			List<Account> accounts = OrderAccounts();
			if (accounts.Count == 0) { SetStatus(ActivarCopytrading ? "La cuenta maestra no está disponible." : "Marca al menos una cuenta."); return; }
			ReadBoxes();
			double distance = ParseDouble(distanceBox, 40);
			double price = pendingByPrice ? distance : (action == OrderAction.Buy
				? (type == OrderType.Limit ? market - distance : market + distance)
				: (type == OrderType.Limit ? market + distance : market - distance));
			price = Instrument.MasterInstrument.RoundToTickSize(price);
			foreach (Account account in accounts)
			{
				RccSizeResult size = ComputeSize(account, Math.Abs(SignedQty(FindPosition(account))));
				if (size.Blocked || size.Contracts < 1) { SetStatus(size.Reason); continue; }
				placedStopPoints = size.StopPointsUsed;
				userStopPoints = ParseInt(stopBox, 40);
				double limit = type == OrderType.Limit ? price : 0;
				double stop = type == OrderType.StopMarket ? price : 0;
				Order order = account.CreateOrder(Instrument, action, type, OrderEntry.Manual, TimeInForce.Day, size.Contracts, limit, stop, "", "RCC-PEND", DateTime.MaxValue, null);
				account.Submit(new[] { order });
				Log("Orden colocada en " + price.ToString(CultureInfo.InvariantCulture) + " en " + account.Name);
				SetStatus("Orden en espera colocada en " + price.ToString(CultureInfo.InvariantCulture) + " (" + account.Name + ").");
			}
			PaintState();
		}

		private void SubmitMarket(Account account, OrderAction action, int qty, string name)
		{
			if (qty < 1 || State != State.Realtime) return;
			Order order = account.CreateOrder(Instrument, action, OrderType.Market, OrderEntry.Manual, TimeInForce.Day, qty, 0, 0, "", name, DateTime.MaxValue, null);
			account.Submit(new[] { order });
			Log(name + " " + action + " " + qty + " " + account.Name);
		}

		private void CancelPending()
		{
			List<Account> accounts = ResolveActionAccounts(false, true);
			if (accounts.Count == 0)
			{
				SetStatus("No hay cuentas disponibles para anular órdenes en espera.");
				return;
			}
			int count = 0;
			List<string> acted = new List<string>();
			foreach (Account account in accounts)
			{
				int canceled = CancelPendingEntries(account);
				if (canceled > 0)
				{
					count += canceled;
					acted.Add(account.Name);
				}
			}
			if (count > 0)
				SetStatus(count + " orden(es) en espera anuladas en " + string.Join(", ", acted.ToArray()) + ".");
			else
				SetStatus("Sin órdenes en espera activas en " + string.Join(", ", accounts.Select(a => a.Name).ToArray()) + " para " + Instrument.MasterInstrument.Name + ".");
			PaintState();
		}

		private void FlattenSelected()
		{
			List<Account> accounts = ResolveActionAccounts(true, true);
			if (accounts.Count == 0)
			{
				SetStatus("No hay cuentas disponibles para cerrar todo.");
				return;
			}
			int totalContracts = 0;
			int totalCanceled = 0;
			List<string> acted = new List<string>();
			foreach (Account account in accounts)
			{
				int closedContracts;
				int canceledOrders;
				FlattenAccount(account, out closedContracts, out canceledOrders);
				if (closedContracts > 0 || canceledOrders > 0)
				{
					totalContracts += closedContracts;
					totalCanceled += canceledOrders;
					acted.Add(account.Name);
				}
			}
			if (totalContracts > 0 || totalCanceled > 0)
			{
				SetStatus("Cerrar todo en " + string.Join(", ", acted.ToArray()) + ": " + totalContracts + " contrato(s) cerrados y " + totalCanceled + " orden(es) anuladas.");
				ScheduleChartLines();
			}
			else
			{
				SetStatus("Sin posiciones ni órdenes abiertas en " + string.Join(", ", accounts.Select(a => a.Name).ToArray()) + " para " + Instrument.MasterInstrument.Name + ".");
			}
			PaintState();
		}

		private void FlattenAccount(Account account)
		{
			int ignoredContracts;
			int ignoredOrders;
			FlattenAccount(account, out ignoredContracts, out ignoredOrders);
		}

		private void FlattenAccount(Account account, out int closedContracts, out int canceledOrders)
		{
			closedContracts = 0;
			canceledOrders = 0;
			if (account == null) return;

			Position position = FindPosition(account);
			int signed = SignedQty(position);
			closedContracts = Math.Abs(signed);

			List<Instrument> flattenInstruments = new List<Instrument>();
			if (Instrument != null) flattenInstruments.Add(Instrument);
			if (position != null && position.Instrument != null && !flattenInstruments.Any(i => string.Equals(i.FullName, position.Instrument.FullName, StringComparison.OrdinalIgnoreCase)))
				flattenInstruments.Add(position.Instrument);

			List<Order> workingOrders = new List<Order>();
			foreach (Order order in Snapshot(account))
			{
				if (!MatchesInstrument(order.Instrument) || !IsCancelable(order)) continue;
				workingOrders.Add(order);
				if (order.Instrument != null && !flattenInstruments.Any(i => string.Equals(i.FullName, order.Instrument.FullName, StringComparison.OrdinalIgnoreCase)))
					flattenInstruments.Add(order.Instrument);
			}
			canceledOrders = workingOrders.Count;

			if (workingOrders.Count > 0)
			{
				try
				{
					account.Cancel(workingOrders.ToArray());
					Log("Canceladas " + workingOrders.Count + " orden(es) en " + account.Name + " (" + Instrument.MasterInstrument.Name + ").");
				}
				catch (Exception ex)
				{
					Log("Error al cancelar órdenes en " + account.Name + ": " + ex.Message);
				}
			}

			if (closedContracts > 0 || canceledOrders > 0)
			{
				bool flattened = false;
				try
				{
					account.Flatten(flattenInstruments);
					flattened = true;
					Log("Flatten ejecutado en " + account.Name + " (" + closedContracts + " contratos, " + canceledOrders + " órdenes).");
				}
				catch (Exception ex)
				{
					Log("Account.Flatten falló en " + account.Name + ", usando orden Market: " + ex.Message);
				}

				if (!flattened && signed != 0)
				{
					OrderAction exitAction = signed > 0 ? OrderAction.Sell : OrderAction.Buy;
					SubmitMarket(account, exitAction, Math.Abs(signed), "RCC-EXIT");
				}
			}

			ResetAccountTradeState(account.Name);
			ScheduleChartLines();
		}
		#endregion

		#region Barra 5 - Proteccion
		private void OnExecution(object sender, ExecutionEventArgs e)
		{
			if (!isManager || e.Execution == null || e.Execution.Order == null) return;
			Order order = e.Execution.Order;
			if (!MatchesInstrument(order.Instrument)) return;
			if (order.Name == null || !order.Name.StartsWith(OrderPrefix, StringComparison.Ordinal)) return;
			AppendExecution(e.Execution);
			if (order.OrderState != OrderState.Filled) return;
			if (order.Name == "RCC-ENTRY" || order.Name == "RCC-PEND" || order.Name == "RCC-COPY")
				ChartControl.Dispatcher.InvokeAsync(new Action(delegate { Protect(order.Account); }));
			else if (order.Name == "RCC-STOP")
				ChartControl.Dispatcher.InvokeAsync(new Action(delegate { FinishTrade(order.Account, "Stop ejecutado. Posición cerrada."); }));
			else if (order.Name == "RCC-TARGET")
				ChartControl.Dispatcher.InvokeAsync(new Action(delegate { FinishTrade(order.Account, "Objetivo alcanzado. Posición cerrada."); }));
			else if (order.Name == "RCC-EXIT")
				ChartControl.Dispatcher.InvokeAsync(new Action(delegate { Protect(order.Account); }));
		}

		private void OnOrderUpdate(object sender, OrderEventArgs e)
		{
			if (!isManager || e == null || e.Order == null) return;
			if (!MatchesInstrument(e.Order.Instrument)) return;
			if (e.OrderState == OrderState.Rejected)
			{
				string detail = !string.IsNullOrEmpty(e.Comment) ? e.Comment : e.Error.ToString();
				string orderLabel = string.IsNullOrEmpty(e.Order.Name) ? e.Order.OrderType.ToString() : e.Order.Name;
				string accName = e.Order.Account == null ? "" : e.Order.Account.Name;
				string msg = "NT8 rechazó " + orderLabel + " en " + accName + ": " + detail;
				if (ChartControl != null)
					ChartControl.Dispatcher.InvokeAsync(new Action(delegate { SetStatus(msg); PaintState(); }));
			}
			else if (e.OrderState == OrderState.Working || e.OrderState == OrderState.Accepted || e.OrderState == OrderState.Cancelled)
			{
				if (ChartControl != null)
					ChartControl.Dispatcher.InvokeAsync(new Action(delegate { ScheduleChartLines(); }));
			}
		}

		private void OnPositionUpdate(object sender, PositionEventArgs e)
		{
			if (!isManager || e == null || e.Position == null) return;
			if (!MatchesInstrument(e.Position.Instrument)) return;
			Account acc = e.Position.Account;
			if (acc == null) return;
			if (e.MarketPosition == MarketPosition.Flat || e.Quantity == 0)
			{
				if (ChartControl != null)
					ChartControl.Dispatcher.InvokeAsync(new Action(delegate
					{
						ResetAccountTradeState(acc.Name);
						ScheduleChartLines();
					}));
			}
			else if (ChartControl != null)
			{
				ChartControl.Dispatcher.InvokeAsync(new Action(delegate { ScheduleChartLines(); }));
			}
		}

		private void ResetAccountTradeState(string accountName)
		{
			if (string.IsNullOrEmpty(accountName)) return;
			beDoneAccounts.Remove(accountName);
			lastPositionEntry.Remove(accountName);
			lastPositionSign.Remove(accountName);
			lastStopChangeUtc.Remove(accountName);
			levelDone.RemoveWhere(k => k.StartsWith(accountName + "|", StringComparison.Ordinal));
		}

		private void Protect(Account account)
		{
			Position position = FindPosition(account);
			int signed = SignedQty(position);
			if (signed == 0)
			{
				CancelNamed(account, "RCC-STOP");
				CancelNamed(account, "RCC-TARGET");
				ResetAccountTradeState(account.Name);
				targetRejected = false;
				ScheduleChartLines();
				return;
			}
			ReadBoxes();
			double avg = position.AveragePrice;
			double stopDistance = placedStopPoints > 0 ? placedStopPoints : ParseInt(stopBox, 40);
			double targetDistance = ParseInt(stopBox, 40) * ParseDouble(rrBox, 2);
			bool longSide = signed > 0;
			double stopPrice = Instrument.MasterInstrument.RoundToTickSize(longSide ? avg - stopDistance : avg + stopDistance);
			double targetPrice = Instrument.MasterInstrument.RoundToTickSize(longSide ? avg + targetDistance : avg - targetDistance);
			int qty = Math.Abs(signed);
			OrderAction exit = longSide ? OrderAction.Sell : OrderAction.Buy;
			if (targetOn && Math.Abs(targetPrice - avg) < Instrument.MasterInstrument.TickSize)
			{
				targetOn = false;
				SetStatus("El objetivo queda demasiado cerca de la entrada. Revisa el RR.");
			}
			string oco = "RCC" + DateTime.UtcNow.Ticks.ToString(CultureInfo.InvariantCulture).Substring(8);
			if (ActivarCopytrading && string.Equals(account.Name, (CuentaMaestra ?? "").Trim(), StringComparison.Ordinal))
			{
				lastMasterStop = stopPrice;
				lastMasterTarget = targetPrice;
			}
			else if (StopSeguidoras == RccCopyStop.Replicada && lastMasterStop > 0)
			{
				stopPrice = lastMasterStop;
				targetPrice = lastMasterTarget;
			}
			ReplaceProtection(account, exit, qty, stopPrice, targetOn && !targetRejected ? targetPrice : 0, oco);
			Log("Protección " + account.Name + " stop " + stopPrice.ToString(CultureInfo.InvariantCulture));
			ScheduleChartLines();
		}

		private void ReplaceProtection(Account account, OrderAction exit, int qty, double stopPrice, double targetPrice, string oco)
		{
			CancelNamed(account, "RCC-STOP");
			CancelNamed(account, "RCC-TARGET");
			Order stop = account.CreateOrder(Instrument, exit, OrderType.StopMarket, OrderEntry.Manual, TimeInForce.Day, qty, 0, stopPrice, targetPrice > 0 ? oco : "", "RCC-STOP", DateTime.MaxValue, null);
			account.Submit(new[] { stop });
			if (targetPrice > 0)
			{
				Order target = account.CreateOrder(Instrument, exit, OrderType.Limit, OrderEntry.Manual, TimeInForce.Day, qty, targetPrice, 0, oco, "RCC-TARGET", DateTime.MaxValue, null);
				account.Submit(new[] { target });
			}
		}

		private void MoveStopsToEntry()
		{
			List<Account> accounts = ResolveActionAccounts(true, false);
			if (accounts.Count == 0)
			{
				SetStatus("No hay cuentas disponibles para mover el stop a entrada.");
				return;
			}
			int moved = 0;
			List<string> movedAccounts = new List<string>();
			string lastReason = "";
			foreach (Account account in accounts)
			{
				string reason;
				if (MoveStopTo(account, FindPosition(account), "entry", true, out reason))
				{
					moved++;
					movedAccounts.Add(account.Name);
				}
				else if (!string.IsNullOrEmpty(reason))
				{
					lastReason = reason;
				}
			}
			if (moved > 0)
			{
				SetStatus("Stop llevado a entrada en " + string.Join(", ", movedAccounts.ToArray()) + ".");
				ScheduleChartLines();
			}
			else
			{
				SetStatus(string.IsNullOrEmpty(lastReason)
					? "Sin posición abierta en " + string.Join(", ", accounts.Select(a => a.Name).ToArray()) + " para " + Instrument.MasterInstrument.Name + "."
					: lastReason);
			}
			PaintState();
		}

		private static bool IsExitAction(OrderAction action, int signed)
		{
			if (signed > 0) return action == OrderAction.Sell || action == OrderAction.SellShort;
			if (signed < 0) return action == OrderAction.Buy || action == OrderAction.BuyToCover;
			return false;
		}

		private List<Order> FindProtectiveStops(Account account, int signed)
		{
			List<Order> stops = new List<Order>();
			if (account == null || signed == 0) return stops;
			foreach (Order order in Snapshot(account))
			{
				if (!MatchesInstrument(order.Instrument)) continue;
				if (!IsWorking(order)) continue;
				if (order.OrderType != OrderType.StopMarket && order.OrderType != OrderType.StopLimit) continue;
				if (string.Equals(order.Name, "RCC-STOP", StringComparison.Ordinal) || IsExitAction(order.OrderAction, signed))
					stops.Add(order);
			}
			return stops;
		}

		private Order FindProtectiveStop(Account account, int signed)
		{
			List<Order> stops = FindProtectiveStops(account, signed);
			foreach (Order order in stops)
				if (string.Equals(order.Name, "RCC-STOP", StringComparison.Ordinal)) return order;
			return stops.Count > 0 ? stops[0] : null;
		}

		private static bool CanModifyStop(Order order)
		{
			if (order == null) return false;
			if (order.OrderState == OrderState.PartFilled
				|| order.OrderState == OrderState.CancelPending
				|| order.OrderState == OrderState.CancelSubmitted
				|| order.OrderState == OrderState.ChangePending
				|| order.OrderState == OrderState.ChangeSubmitted)
				return false;
			return IsWorking(order);
		}

		private double CurrentMarketPrice()
		{
			if (lastPrice > 0) return lastPrice;
			try { if (CurrentBar >= 0 && Close[0] > 0) return Close[0]; } catch (Exception) { }
			try { double bid = GetCurrentBid(); if (bid > 0) return bid; } catch (Exception) { }
			try { double ask = GetCurrentAsk(); if (ask > 0) return ask; } catch (Exception) { }
			return 0;
		}

		private double CurrentExitReferencePrice(bool longSide)
		{
			double last = CurrentMarketPrice();
			double quote = 0;
			try { quote = longSide ? GetCurrentBid() : GetCurrentAsk(); } catch (Exception) { quote = 0; }
			if (quote > 0 && last > 0)
				return longSide ? Math.Min(last, quote) : Math.Max(last, quote);
			return quote > 0 ? quote : last;
		}

		private bool MoveStopTo(Account account, Position position, string mode)
		{
			string ignored;
			return MoveStopTo(account, position, mode, false, out ignored);
		}

		private bool MoveStopTo(Account account, Position position, string mode, bool manual, out string reason)
		{
			reason = "";
			int signed = SignedQty(position);
			if (signed == 0) { reason = "No hay posición abierta en " + (account == null ? "" : account.Name) + "."; return false; }
			bool longSide = signed > 0;
			double market = CurrentExitReferencePrice(longSide);
			if (market <= 0) { reason = "Aún no hay precio en tiempo real."; return false; }
			DateTime lastAt;
			if (!manual && lastStopChangeUtc.TryGetValue(account.Name, out lastAt) && (DateTime.UtcNow - lastAt).TotalMilliseconds < 350)
				return false;

			ReadBoxes();
			double tick = Instrument.MasterInstrument.TickSize > 0 ? Instrument.MasterInstrument.TickSize : 0.25;
			double avg = position.AveragePrice;
			double offset = Math.Max(0, ParseDouble(beOffsetBox, 1));
			double trailDist = Math.Max(tick, ParseDouble(trailDistBox, 10));
			double trailStep = Math.Max(tick, ParseDouble(trailStepBox, 1));
			double maxValidLong = Instrument.MasterInstrument.RoundToTickSize(market - tick);
			double minValidShort = Instrument.MasterInstrument.RoundToTickSize(market + tick);

			double desired;
			if (mode == "entry")
			{
				desired = Instrument.MasterInstrument.RoundToTickSize(longSide ? avg + offset : avg - offset);
				bool validWithOffset = longSide ? desired <= maxValidLong : desired >= minValidShort;
				if (!validWithOffset)
				{
					double pureBe = Instrument.MasterInstrument.RoundToTickSize(avg);
					bool validPureBe = longSide ? pureBe <= maxValidLong : pureBe >= minValidShort;
					if (validPureBe)
						desired = pureBe;
					else
					{
						reason = "Precio actual (" + market.ToString("0.##", CultureInfo.InvariantCulture) + ") aún no supera la entrada (" + avg.ToString("0.##", CultureInfo.InvariantCulture) + ") para mover a BE.";
						return false;
					}
				}
			}
			else if (mode == "trail")
			{
				desired = Instrument.MasterInstrument.RoundToTickSize(longSide ? market - trailDist : market + trailDist);
				if (longSide && desired > maxValidLong) desired = maxValidLong;
				if (!longSide && desired < minValidShort) desired = minValidShort;
			}
			else
			{
				return false;
			}

			Instrument orderInstrument = (position != null && position.Instrument != null) ? position.Instrument : Instrument;
			List<Order> stops = FindProtectiveStops(account, signed);
			if (stops.Count == 0)
			{
				OrderAction exitAction = longSide ? OrderAction.Sell : OrderAction.Buy;
				Order created = account.CreateOrder(orderInstrument, exitAction, OrderType.StopMarket, OrderEntry.Manual, TimeInForce.Day, Math.Abs(signed), 0, desired, "", "RCC-STOP", DateTime.MaxValue, null);
				try
				{
					account.Submit(new[] { created });
					lastStopChangeUtc[account.Name] = DateTime.UtcNow;
					if (mode == "entry") beDoneAccounts.Add(account.Name);
					Log("Stop protector creado en " + desired.ToString("0.#####", CultureInfo.InvariantCulture) + " (" + mode + ") en " + account.Name + ".");
					SetStatus((mode == "entry" ? "BE aplicado en " : "Trailing activo en ") + account.Name + ": stop creado en " + desired.ToString("0.#####", CultureInfo.InvariantCulture));
					ScheduleChartLines();
					return true;
				}
				catch (Exception ex)
				{
					reason = "No se pudo crear el stop en " + account.Name + ": " + ex.Message;
					Log(reason);
					return false;
				}
			}

			double eps = tick * 0.5;
			List<Order> toChange = new List<Order>();
			double firstCurrentStop = 0;
			bool anyPendingChange = false;
			foreach (Order stop in stops)
			{
				if (!CanModifyStop(stop)) { anyPendingChange = true; continue; }
				double currentStop = stop.StopPrice;
				if (firstCurrentStop <= 0) firstCurrentStop = currentStop;
				bool improves = currentStop <= 0 || (longSide ? desired > currentStop + eps : desired < currentStop - eps);
				if (!improves) continue;
				if (mode == "trail" && currentStop > 0 && Math.Abs(desired - currentStop) + eps < trailStep) continue;
				// NinjaTrader 8 Account.Change() lee StopPriceChanged / LimitPriceChanged / QuantityChanged (NO StopPrice).
				stop.QuantityChanged = stop.Quantity;
				stop.StopPriceChanged = desired;
				if (stop.OrderType == OrderType.StopLimit)
					stop.LimitPriceChanged = Instrument.MasterInstrument.RoundToTickSize(desired + (stop.LimitPrice - currentStop));
				else
					stop.LimitPriceChanged = 0;
				toChange.Add(stop);
			}

			if (toChange.Count == 0)
			{
				if (anyPendingChange)
				{
					reason = "El stop está en proceso de actualización.";
				}
				else if (mode == "entry")
				{
					beDoneAccounts.Add(account.Name);
					reason = "El stop (" + firstCurrentStop.ToString("0.#####", CultureInfo.InvariantCulture) + ") ya protege igual o mejor que entrada.";
				}
				return false;
			}

			try
			{
				account.Change(toChange.ToArray());
				lastStopChangeUtc[account.Name] = DateTime.UtcNow;
				if (mode == "entry")
				{
					beDoneAccounts.Add(account.Name);
					Log("Break Even ejecutado en " + account.Name + ": stop movido de " + firstCurrentStop.ToString("0.#####", CultureInfo.InvariantCulture) + " a " + desired.ToString("0.#####", CultureInfo.InvariantCulture));
					SetStatus("Break Even aplicado en " + account.Name + ": stop en " + desired.ToString("0.#####", CultureInfo.InvariantCulture));
				}
				else if (mode == "trail")
				{
					Log("Trailing ejecutado en " + account.Name + ": stop movido a " + desired.ToString("0.#####", CultureInfo.InvariantCulture));
					SetStatus("Trailing activo en " + account.Name + ": stop movido a " + desired.ToString("0.#####", CultureInfo.InvariantCulture));
				}
				ScheduleChartLines();
				return true;
			}
			catch (Exception ex)
			{
				reason = "No se pudo mover el stop en " + account.Name + ": " + ex.Message;
				Log(reason);
				return false;
			}
		}

		private void WatchProtectionFast()
		{
			try
			{
				WatchProtection();
				PaintState();
			}
			catch (Exception ex) { Log(ex.Message); }
		}

		private void WatchProtection()
		{
			if (!isManager) return;
			SyncStopParams();
			double market = CurrentMarketPrice();
			if (market <= 0) return;
			double beTrig = Math.Max(0, ParseDouble(beTriggerBox, 10));
			double trailStart = Math.Max(0, ParseDouble(trailStartBox, 14));
			foreach (Account account in ResolveActionAccounts(true, false))
			{
				Position position = FindPosition(account);
				int signed = SignedQty(position);
				if (signed == 0)
				{
					if (lastPositionSign.ContainsKey(account.Name) || beDoneAccounts.Contains(account.Name))
						ResetAccountTradeState(account.Name);
					continue;
				}
				double avg = position.AveragePrice;
				int prevSign;
				double prevEntry;
				if (!lastPositionSign.TryGetValue(account.Name, out prevSign)
					|| prevSign != Math.Sign(signed)
					|| !lastPositionEntry.TryGetValue(account.Name, out prevEntry)
					|| Math.Abs(prevEntry - avg) > Instrument.MasterInstrument.TickSize * 0.5)
				{
					ResetAccountTradeState(account.Name);
					lastPositionSign[account.Name] = Math.Sign(signed);
					lastPositionEntry[account.Name] = avg;
				}
				double favorable = signed > 0 ? market - avg : avg - market;
				if (beOn && !beDoneAccounts.Contains(account.Name) && favorable >= beTrig)
					MoveStopTo(account, position, "entry");
				if (trailOn && favorable >= trailStart)
					MoveStopTo(account, position, "trail");
				ApplyLevels(account, position, favorable);
			}
		}

		private void SyncStopParams()
		{
			double bt = ParseDouble(beTriggerBox, 10);
			double bo = ParseDouble(beOffsetBox, 1);
			double ts = ParseDouble(trailStartBox, 14);
			double td = ParseDouble(trailDistBox, 10);
			double tp = ParseDouble(trailStepBox, 1);
			Account primary = PrimaryAccount();
			string pName = primary == null ? "" : primary.Name;
			lock (stopParamLock)
			{
				cachedBeTrigger = bt;
				cachedBeOffset = bo;
				cachedTrailStart = ts;
				cachedTrailDist = td;
				cachedTrailStep = tp;
				primaryAccountName = pName;
			}
		}

		private void ScheduleChartLines()
		{
			if (!isManager || State != State.Realtime) return;
			try
			{
				TriggerCustomEvent(delegate { UpdateChartStopLines(); }, null);
			}
			catch (Exception) { }
		}

		private void UpdateChartStopLines()
		{
			if (!isManager || State != State.Realtime) return;
			try
			{
				string accName;
				double bt;
				double ts;
				lock (stopParamLock)
				{
					accName = primaryAccountName;
					bt = cachedBeTrigger;
					ts = cachedTrailStart;
				}
				Account account = FindAccount(accName);
				Position position = account == null ? null : FindPosition(account);
				int signed = SignedQty(position);
				if (signed == 0)
				{
					foreach (Account candidate in Account.All)
					{
						Position candPos = FindPosition(candidate);
						if (SignedQty(candPos) != 0)
						{
							account = candidate;
							position = candPos;
							signed = SignedQty(candPos);
							break;
						}
					}
				}
				if (signed == 0)
				{
					RemoveDrawObject(LineTagBe);
					RemoveDrawObject(LineTagTrail);
					RemoveDrawObject(LineTagStop);
					return;
				}
				double avg = position.AveragePrice;
				bool longSide = signed > 0;
				if (beOn && !beDoneAccounts.Contains(account.Name) && bt > 0)
				{
					double beTriggerPrice = Instrument.MasterInstrument.RoundToTickSize(longSide ? avg + bt : avg - bt);
					Draw.HorizontalLine(this, LineTagBe, false, beTriggerPrice, ChartBeBrush, DashStyleHelper.Dash, 1);
				}
				else
				{
					RemoveDrawObject(LineTagBe);
				}
				if (trailOn && ts > 0)
				{
					double trailTriggerPrice = Instrument.MasterInstrument.RoundToTickSize(longSide ? avg + ts : avg - ts);
					Draw.HorizontalLine(this, LineTagTrail, false, trailTriggerPrice, ChartTrailBrush, DashStyleHelper.Dot, 1);
				}
				else
				{
					RemoveDrawObject(LineTagTrail);
				}
				Order activeStop = FindProtectiveStop(account, signed);
				if (activeStop != null && activeStop.StopPrice > 0)
					Draw.HorizontalLine(this, LineTagStop, false, activeStop.StopPrice, ChartStopBrush, DashStyleHelper.Solid, 1);
				else
					RemoveDrawObject(LineTagStop);
			}
			catch (Exception) { }
		}
		#endregion

		#region Barra 6 - Limites
		private double DayPnl(Account account)
		{
			try
			{
				return account.Get(AccountItem.RealizedProfitLoss, Currency.UsDollar) + account.Get(AccountItem.UnrealizedProfitLoss, Currency.UsDollar);
			}
			catch (Exception)
			{
				return 0;
			}
		}

		private bool IsLocked()
		{
			return lockUntil > DateTime.Now;
		}

		private DateTime NextReset(DateTime from)
		{
			TimeSpan clock;
			if (!TimeSpan.TryParseExact(resetBox == null ? "09:30" : resetBox.Text.Trim(), "hh\\:mm", CultureInfo.InvariantCulture, out clock))
				clock = new TimeSpan(9, 30, 0);
			DateTime today = from.Date + clock;
			return from < today ? today : today.AddDays(1);
		}

		private void WatchLimits()
		{
			if (!limitsOn) return;
			if (IsLocked()) return;
			double maxLoss = ParseDouble(lossBox, 500);
			double goal = ParseDouble(goalBox, 0);
			foreach (Account account in SelectedAccounts())
			{
				double day = DayPnl(account);
				if (maxLoss > 0 && day <= -maxLoss)
				{
					lockUntil = NextReset(DateTime.Now);
					SaveSettings();
					SetStatus("LIMITE MAXIMO TOCADO ($" + maxLoss.ToString("0.##", CultureInfo.InvariantCulture) + "). Operativa bloqueada. Liberación automática: " + lockUntil.ToString("dd/MM/yyyy HH:mm", CultureInfo.InvariantCulture));
					if (flattenOnLock && !closeOnLockUsed)
					{
						closeOnLockUsed = true;
						FlattenAccount(account);
					}
					return;
				}
				if (goal > 0 && day >= goal)
				{
					lockUntil = NextReset(DateTime.Now);
					SaveSettings();
					SetStatus("OBJETIVO CONSEGUIDO ($" + goal.ToString("0.##", CultureInfo.InvariantCulture) + "). Operativa bloqueada. Liberación automática: " + lockUntil.ToString("dd/MM/yyyy HH:mm", CultureInfo.InvariantCulture));
					return;
				}
			}
		}
		#endregion

		#region Barra 7 - Niveles
		private void ApplyLevels(Account account, Position position, double favorable)
		{
			if (!ActivarNiveles) return;
			if (ActivarCopytrading && !string.Equals(account.Name, (CuentaMaestra ?? "").Trim(), StringComparison.Ordinal)) return;
			double unit = MedirNiveles == RccLevelUnit.RR ? ParseInt(stopBox, 40) : 1;
			TryLevel(account, position, favorable, 1, Nivel1Disparo * unit, Nivel1Contratos);
			TryLevel(account, position, favorable, 2, Nivel2Disparo * unit, Nivel2Contratos);
			TryLevel(account, position, favorable, 3, Nivel3Disparo * unit, Nivel3Contratos);
		}

		private void TryLevel(Account account, Position position, double favorable, int level, double trigger, int contracts)
		{
			if (trigger <= 0 || contracts < 1 || favorable < trigger) return;
			string key = account.Name + "|" + level;
			if (levelDone.Contains(key)) return;
			int open = Math.Abs(SignedQty(position));
			int qty = contracts;
			if (DejarUnoCorriendo && open - qty < 1)
			{
				levelDone.Add(key);
				SetStatus("Nivel " + level + ": solo queda 1 contrato, se deja correr.");
				return;
			}
			if (qty >= open) qty = DejarUnoCorriendo ? open - 1 : open;
			if (qty < 1) return;
			levelDone.Add(key);
			OrderAction action = SignedQty(position) > 0 ? OrderAction.Sell : OrderAction.Buy;
			SubmitMarket(account, action, qty, "RCC-EXIT");
			if (level == 1 && StopAEntradaTrasNivel1) MoveStopTo(account, position, "entry");
			SetStatus("Nivel " + level + " alcanzado: cerrados " + qty + " contrato(s), quedan " + (open - qty) + ".");
		}
		#endregion

		#region Barra 8 - Copytrading
		private void CopySync()
		{
			if (!ActivarCopytrading) return;
			Account master = FindAccount((CuentaMaestra ?? "").Trim());
			if (master == null) return;
			int masterQty = SignedQty(FindPosition(master));
			int absMaster = Math.Abs(masterQty);
			if (absMaster == 0)
			{
				masterPeak = 0;
				riskTargets.Clear();
				followerDone.Clear();
			}
			else if (absMaster > masterPeak) masterPeak = absMaster;
			foreach (Account follower in SelectedAccounts())
			{
				if (string.Equals(follower.Name, master.Name, StringComparison.Ordinal)) continue;
				int target = FollowerTarget(follower, masterQty);
				int have = SignedQty(FindPosition(follower));
				if (absMaster > 0 && have == 0 && followerDone.Contains(follower.Name)) continue;
				if (absMaster == 0) followerDone.Remove(follower.Name);
				int haveNow = have + PendingCopy(follower);
				int diff = target - haveNow;
				if (diff == 0) continue;
				if (target == 0 && have != 0) followerDone.Add(follower.Name);
				SubmitMarket(follower, diff > 0 ? OrderAction.Buy : OrderAction.Sell, Math.Abs(diff), "RCC-COPY");
			}
		}

		private int FollowerTarget(Account follower, int masterQty)
		{
			if (masterQty == 0 || masterPeak == 0) return 0;
			int cap = TopeSeguidora > 0 ? TopeSeguidora : int.MaxValue;
			int sign = masterQty > 0 ? 1 : -1;
			int raw;
			if (TamanoSeguidoras == RccCopySize.AsignacionManual)
			{
				raw = ManualQty(follower.Name);
				if (raw < 1) { Log(follower.Name + " no está en la asignación manual."); return 0; }
			}
			else if (TamanoSeguidoras == RccCopySize.RiesgoPropio)
			{
				if (!riskTargets.ContainsKey(follower.Name))
				{
					RccSizeResult size = ComputeSize(follower, 0);
					riskTargets[follower.Name] = size.Blocked ? 0 : size.Contracts;
				}
				raw = riskTargets[follower.Name];
			}
			else raw = Math.Abs(masterQty);
			if (SeguirReducciones && masterPeak > 0)
				raw = (int)Math.Floor(raw * (Math.Abs(masterQty) / (double)masterPeak));
			if (raw > cap) raw = cap;
			return sign * raw;
		}

		private int ManualQty(string accountName)
		{
			string[] parts = (AsignacionManual ?? "").Replace("\r", ",").Replace("\n", ",").Split(',');
			foreach (string part in parts)
			{
				string row = part.Trim();
				int cut = row.LastIndexOf(':');
				if (cut < 0) cut = row.LastIndexOf('=');
				if (cut < 1) continue;
				string name = row.Substring(0, cut).Trim();
				int qty;
				if (string.Equals(name, accountName, StringComparison.OrdinalIgnoreCase) && int.TryParse(row.Substring(cut + 1).Trim(), out qty))
					return qty;
			}
			return 0;
		}
		#endregion

		#region Barra 9 - Diario
		private void AppendExecution(Execution execution)
		{
			try
			{
				string path = Path.Combine(DataFolder(), "executions_" + DateTime.Now.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture) + ".csv");
				bool header = !File.Exists(path);
				using (StreamWriter writer = new StreamWriter(path, true, Encoding.UTF8))
				{
					if (header) writer.WriteLine("hora,cuenta,instrumento,accion,cantidad,precio,comision,etiqueta,orden");
					Order order = execution.Order;
					writer.WriteLine(string.Join(",",
						DateTime.Now.ToString("HH:mm:ss", CultureInfo.InvariantCulture),
						Csv(order.Account.Name),
						Csv(order.Instrument.FullName),
						order.OrderAction.ToString(),
						execution.Quantity.ToString(CultureInfo.InvariantCulture),
						execution.Price.ToString(CultureInfo.InvariantCulture),
						execution.Commission.ToString(CultureInfo.InvariantCulture),
						Csv(order.Name),
						Csv(order.OrderId)));
				}
			}
			catch (Exception ex) { Log("No se pudo escribir la ejecución: " + ex.Message); }
		}

		private void ExportJournal()
		{
			Account account = PrimaryAccount();
			if (account == null) { SetStatus("Marca al menos una cuenta."); return; }
			string day = DateTime.Now.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);
			string source = Path.Combine(DataFolder(), "executions_" + day + ".csv");
			if (!File.Exists(source)) { SetStatus("Hoy no hay trades cerrados en " + account.Name + "."); return; }
			List<RccFill> fills = new List<RccFill>();
			string[] lines = File.ReadAllLines(source);
			for (int i = 1; i < lines.Length; i++)
			{
				string[] cell = lines[i].Split(',');
				if (cell.Length < 6 || cell[1] != account.Name) continue;
				fills.Add(new RccFill
				{
					Time = cell[0],
					Action = cell[3],
					Qty = int.Parse(cell[4], CultureInfo.InvariantCulture),
					Price = double.Parse(cell[5], CultureInfo.InvariantCulture),
					Commission = cell.Length > 6 ? double.Parse(cell[6], CultureInfo.InvariantCulture) : 0
				});
			}
			List<string> trades = new List<string>();
			List<RccFill> open = new List<RccFill>();
			foreach (RccFill fill in fills)
			{
				bool buy = fill.Action.IndexOf("Buy", StringComparison.OrdinalIgnoreCase) >= 0;
				if (open.Count == 0 || open[0].Buy == buy) { fill.Buy = buy; open.Add(fill); continue; }
				int left = fill.Qty;
				while (left > 0 && open.Count > 0)
				{
					RccFill entry = open[0];
					int matched = Math.Min(left, entry.Qty);
					double points = entry.Buy ? fill.Price - entry.Price : entry.Price - fill.Price;
					double gross = points * Instrument.MasterInstrument.PointValue * matched;
					trades.Add(string.Join(",", entry.Time, fill.Time, Csv(Instrument.FullName), entry.Buy ? "Compra" : "Venta", matched.ToString(CultureInfo.InvariantCulture), entry.Price.ToString(CultureInfo.InvariantCulture), fill.Price.ToString(CultureInfo.InvariantCulture), points.ToString(CultureInfo.InvariantCulture), gross.ToString(CultureInfo.InvariantCulture), (entry.Commission + fill.Commission).ToString(CultureInfo.InvariantCulture), (gross - entry.Commission - fill.Commission).ToString(CultureInfo.InvariantCulture)));
					entry.Qty -= matched;
					left -= matched;
					if (entry.Qty == 0) open.RemoveAt(0);
				}
			}
			if (trades.Count == 0) { SetStatus("Hoy no hay trades cerrados en " + account.Name + "."); return; }
			string path = Path.Combine(DataFolder(), "trades_" + account.Name + "_" + day + ".csv");
			File.WriteAllLines(path, new[] { "entrada,salida,instrumento,direccion,cantidad,precioEntrada,precioSalida,puntos,plBruto,comision,plNeto" }.Concat(trades).ToArray(), Encoding.UTF8);
			SetStatus("Diario guardado en " + path);
		}
		#endregion

		private void Watch()
		{
			try
			{
				if (IsLocked() && lockUntil <= DateTime.Now) { lockUntil = DateTime.MinValue; closeOnLockUsed = false; SaveSettings(); }
				WatchLimits();
				WatchProtection();
				CopySync();
				RefreshProjection();
				PaintState();
			}
			catch (Exception ex) { Log(ex.Message); }
		}

		private void PaintState()
		{
			if (redBar == null) return;
			string licenseReason;
			bool licensed = LicenseAllowsOrders(out licenseReason);
			bool locked = IsLocked();
			if (!licensed && RequireLicense) { redBar.Text = licenseReason; redBar.Visibility = Visibility.Visible; }
			else if (locked) { redBar.Text = "CANDADO ACTIVO: Sistema bloqueado hasta " + lockUntil.ToString("dd/MM/yyyy HH:mm", CultureInfo.InvariantCulture) + "."; redBar.Visibility = Visibility.Visible; }
			else redBar.Visibility = Visibility.Collapsed;
			bool canEnter = isManager && licensed && !locked;
			if (buyButton != null) buyButton.IsEnabled = canEnter;
			if (sellButton != null) sellButton.IsEnabled = canEnter;
			if (resetBox != null) resetBox.IsEnabled = !locked;
			Account primary = PrimaryAccount();
			Account displayAcc = primary;
			Position position = displayAcc == null ? null : FindPosition(displayAcc);
			int signed = SignedQty(position);
			if (signed == 0)
			{
				foreach (Account candidate in ResolveActionAccounts(true, false))
				{
					Position candPos = FindPosition(candidate);
					if (SignedQty(candPos) != 0)
					{
						displayAcc = candidate;
						position = candPos;
						signed = SignedQty(candPos);
						break;
					}
				}
			}
			double livePrice = CurrentMarketPrice();
			if (positionText != null)
			{
				if (signed == 0) positionText.Text = "Sin posicion abierta";
				else
				{
					double points = signed > 0 ? livePrice - position.AveragePrice : position.AveragePrice - livePrice;
					string prefix = (primary != null && displayAcc != null && !string.Equals(primary.Name, displayAcc.Name, StringComparison.Ordinal))
						? "[" + displayAcc.Name + "] "
						: "";
					positionText.Text = prefix + (signed > 0 ? "Comprado " : "Vendido ") + Math.Abs(signed) + " desde " + position.AveragePrice.ToString("0.#####", CultureInfo.InvariantCulture) + "   " + (points >= 0 ? "+" : "−") + Math.Abs(points).ToString("0.##", CultureInfo.InvariantCulture) + " pts";
				}
			}
			if (accountText != null && primary != null)
			{
				List<Account> sel = SelectedAccounts();
				string accSummary = sel.Count > 1 ? primary.Name + " (+" + (sel.Count - 1) + ")" : primary.Name;
				accountText.Text = accSummary + " · Hoy " + DayPnl(primary).ToString("+0.00;-0.00;0", CultureInfo.InvariantCulture);
			}
			if (stopMgmtStatusText != null)
			{
				if (signed == 0 || displayAcc == null)
				{
					stopMgmtStatusText.Text = (beOn ? "BE armado (" + ParseDouble(beTriggerBox, 10).ToString("0.##", CultureInfo.InvariantCulture) + " pts)" : "BE apagado")
						+ " · "
						+ (trailOn ? "Trailing (" + ParseDouble(trailStartBox, 14).ToString("0.##", CultureInfo.InvariantCulture) + " / dist " + ParseDouble(trailDistBox, 10).ToString("0.##", CultureInfo.InvariantCulture) + " pts)" : "Trailing apagado");
				}
				else
				{
					double fav = signed > 0 ? livePrice - position.AveragePrice : position.AveragePrice - livePrice;
					Order activeStop = FindProtectiveStop(displayAcc, signed);
					string stopLabel = activeStop != null ? activeStop.StopPrice.ToString("0.#####", CultureInfo.InvariantCulture) : "sin stop";
					string beState = !beOn ? "BE off" : (beDoneAccounts.Contains(displayAcc.Name) ? "BE activo" : "BE " + fav.ToString("+0.##;-0.##;0", CultureInfo.InvariantCulture) + "/" + ParseDouble(beTriggerBox, 10).ToString("0.##", CultureInfo.InvariantCulture) + " pts");
					string trState = !trailOn ? "Trail off" : (fav >= ParseDouble(trailStartBox, 14) ? "Trail siguiendo" : "Trail en " + ParseDouble(trailStartBox, 14).ToString("0.##", CultureInfo.InvariantCulture) + " pts");
					stopMgmtStatusText.Text = beState + " · " + trState + " · Stop: " + stopLabel;
				}
			}
			if (pendingCount != null)
			{
				int pending = 0;
				foreach (Account account in ResolveActionAccounts(false, true)) pending += CountPendingEntries(account);
				pendingCount.Text = pending == 0 ? "Sin ordenes en espera" : pending + (pending == 1 ? " orden en espera" : " ordenes en espera");
			}
			if (statusLine != null) statusLine.Text = statusText;
			RefreshClock();
		}

		// ---- Reloj de mercados y cuenta regresiva de vela ----
		private sealed class ClockMarket
		{
			public string Name; public string ZoneId; public int OpenMin; public int CloseMin; public int LunchStart; public int LunchEnd; public bool Cme;
			public TimeZoneInfo Zone; public bool Resolved;
		}

		private static readonly ClockMarket[] ClockList = new ClockMarket[]
		{
			new ClockMarket { Name = "CME Globex", ZoneId = "Eastern Standard Time", OpenMin = 18 * 60, CloseMin = 17 * 60, Cme = true },
			new ClockMarket { Name = "Nueva York", ZoneId = "Eastern Standard Time", OpenMin = 9 * 60 + 30, CloseMin = 16 * 60 },
			new ClockMarket { Name = "Londres", ZoneId = "GMT Standard Time", OpenMin = 8 * 60, CloseMin = 16 * 60 + 30 },
			new ClockMarket { Name = "Frankfurt", ZoneId = "W. Europe Standard Time", OpenMin = 9 * 60, CloseMin = 17 * 60 + 30 },
			new ClockMarket { Name = "Tokio", ZoneId = "Tokyo Standard Time", OpenMin = 9 * 60, CloseMin = 15 * 60 + 30, LunchStart = 11 * 60 + 30, LunchEnd = 12 * 60 + 30 },
			new ClockMarket { Name = "Sidney", ZoneId = "AUS Eastern Standard Time", OpenMin = 10 * 60, CloseMin = 16 * 60 }
		};

		private int ChartPeriodSeconds()
		{
			try
			{
				if (BarsPeriod == null || BarsPeriod.Value <= 0) return 0;
				if (BarsPeriod.BarsPeriodType == BarsPeriodType.Minute) return BarsPeriod.Value * 60;
				if (BarsPeriod.BarsPeriodType == BarsPeriodType.Second) return BarsPeriod.Value;
			}
			catch { }
			return 0;
		}

		private static string Mmss(double seconds)
		{
			int total = (int)Math.Max(0, Math.Floor(seconds));
			if (total >= 3600) return (total / 3600) + ":" + ((total % 3600) / 60).ToString("00") + ":" + (total % 60).ToString("00");
			return (total / 60).ToString("00") + ":" + (total % 60).ToString("00");
		}

		private static bool ClockIsOpen(ClockMarket m, DateTime local)
		{
			int min = local.Hour * 60 + local.Minute;
			DayOfWeek day = local.DayOfWeek;
			if (m.Cme)
			{
				if (day == DayOfWeek.Saturday) return false;
				if (day == DayOfWeek.Sunday) return min >= m.OpenMin;
				if (day == DayOfWeek.Friday) return min < m.CloseMin;
				return min < m.CloseMin || min >= m.OpenMin;
			}
			if (day == DayOfWeek.Saturday || day == DayOfWeek.Sunday) return false;
			if (m.LunchStart > 0 && min >= m.LunchStart && min < m.LunchEnd) return false;
			return min >= m.OpenMin && min < m.CloseMin;
		}

		private void RefreshClock()
		{
			if (clockHeadline == null || clockMarkets == null) return;
			try
			{
				DateTime utc = DateTime.UtcNow;
				DateTime pc = DateTime.Now;
				int period = ChartPeriodSeconds();
				string head = "Hora " + pc.ToString("HH:mm:ss", CultureInfo.InvariantCulture);
				if (period > 0)
				{
					double sod = pc.TimeOfDay.TotalSeconds;
					head += "  ·  Vela " + (period % 60 == 0 ? (period / 60) + "m" : period + "s") + " cierra en " + Mmss(period - (sod % period));
				}
				clockHeadline.Text = head;
				StringBuilder sb = new StringBuilder();
				foreach (ClockMarket m in ClockList)
				{
					if (!m.Resolved)
					{
						m.Resolved = true;
						try { m.Zone = TimeZoneInfo.FindSystemTimeZoneById(m.ZoneId); } catch { m.Zone = null; }
					}
					if (m.Zone == null) { sb.AppendLine(m.Name.PadRight(11) + " --"); continue; }
					DateTime local = TimeZoneInfo.ConvertTimeFromUtc(utc, m.Zone);
					bool open = ClockIsOpen(m, local);
					string line = m.Name.PadRight(11) + " " + local.ToString("HH:mm:ss", CultureInfo.InvariantCulture) + "  " + (open ? "ABIERTO" : "cerrado");
					if (open && period > 0)
					{
						double anchor = m.OpenMin * 60.0;
						double since = ((local.TimeOfDay.TotalSeconds - anchor) % period + period) % period;
						line += "  vela " + Mmss(period - since);
					}
					sb.AppendLine(line);
				}
				clockMarkets.Text = sb.ToString().TrimEnd();
			}
			catch (Exception)
			{
				clockHeadline.Text = "Reloj no disponible";
			}
		}

		private void RefreshProjection()
		{
			if (projectionText == null) return;
			Account account = PrimaryAccount();
			if (account == null) { projectionText.Text = "Marca al menos una cuenta."; return; }
			RccSizeResult size = ComputeSize(account, Math.Abs(SignedQty(FindPosition(account))));
			if (size.Blocked) { projectionText.Text = "Sin cantidad operable. " + size.Reason; return; }
			projectionText.Text = size.Contracts + " contratos. Arriesgas $" + size.RiskMoney.ToString("0.##", CultureInfo.InvariantCulture)
				+ (targetOn ? " · ganas $" + size.RewardMoney.ToString("0.##", CultureInfo.InvariantCulture) + " si llega el objetivo" : " · sin objetivo")
				+ " · " + size.StopPointsUsed.ToString(CultureInfo.InvariantCulture) + " puntos de stop";
		}

		private void FinishTrade(Account account, string message)
		{
			CancelNamed(account, "RCC-STOP");
			CancelNamed(account, "RCC-TARGET");
			CancelNamed(account, "RCC-PEND");
			ResetAccountTradeState(account.Name);
			ScheduleChartLines();
			SetStatus(message);
		}

		private List<Account> OrderAccounts()
		{
			if (ActivarCopytrading)
			{
				Account master = FindAccount((CuentaMaestra ?? "").Trim());
				List<Account> only = new List<Account>();
				if (master != null) only.Add(master);
				return only;
			}
			return SelectedAccounts();
		}

		private List<Account> SelectedAccounts()
		{
			List<Account> found = new List<Account>();
			if (accountList == null) return found;
			foreach (object child in accountList.Children)
			{
				CheckBox box = child as CheckBox;
				if (box != null && box.IsChecked == true)
				{
					Account account = FindAccount(box.Content as string);
					if (account != null) found.Add(account);
				}
			}
			return found;
		}

		private Account PrimaryAccount()
		{
			List<Account> accounts = SelectedAccounts();
			return accounts.Count == 0 ? null : accounts[0];
		}

		private Account TryGetChartTraderAccount()
		{
			try
			{
				if (ChartControl == null) return null;
				object ownerChart = null;
				System.Reflection.PropertyInfo ownerProp = ChartControl.GetType().GetProperty("OwnerChart");
				if (ownerProp != null) ownerChart = ownerProp.GetValue(ChartControl, null);
				if (ownerChart == null) return null;
				System.Reflection.PropertyInfo ctProp = ownerChart.GetType().GetProperty("ChartTrader");
				object chartTrader = ctProp == null ? null : ctProp.GetValue(ownerChart, null);
				if (chartTrader == null) return null;
				System.Reflection.PropertyInfo accProp = chartTrader.GetType().GetProperty("Account");
				return accProp == null ? null : accProp.GetValue(chartTrader, null) as Account;
			}
			catch (Exception)
			{
				return null;
			}
		}

		private Account PickDefaultAccount()
		{
			Account chartTraderAcc = TryGetChartTraderAccount();
			if (chartTraderAcc != null) return chartTraderAcc;
			foreach (Account account in Account.All)
				if (HasActivePosition(account) || HasWorkingOrders(account)) return account;
			foreach (Account account in Account.All)
				if (string.Equals(account.Name, "Sim101", StringComparison.OrdinalIgnoreCase)) return account;
			foreach (Account account in Account.All)
				if (!string.Equals(account.Name, "Playback101", StringComparison.OrdinalIgnoreCase)) return account;
			foreach (Account account in Account.All) return account;
			return null;
		}

		private bool HasActivePosition(Account account)
		{
			return SignedQty(FindPosition(account)) != 0;
		}

		private bool HasWorkingOrders(Account account)
		{
			if (account == null) return false;
			foreach (Order order in Snapshot(account))
				if (MatchesInstrument(order.Instrument) && IsCancelable(order)) return true;
			return false;
		}

		private List<Account> ResolveActionAccounts(bool preferPosition, bool preferOrders)
		{
			List<Account> selected = SelectedAccounts();
			bool selectedHasActivity = false;
			foreach (Account acc in selected)
			{
				if ((preferPosition && HasActivePosition(acc)) || (preferOrders && HasWorkingOrders(acc)))
				{
					selectedHasActivity = true;
					break;
				}
			}
			if (selectedHasActivity) return selected;

			List<Account> active = new List<Account>();
			Account chartTraderAcc = TryGetChartTraderAccount();
			if (chartTraderAcc != null && ((preferPosition && HasActivePosition(chartTraderAcc)) || (preferOrders && HasWorkingOrders(chartTraderAcc))))
				active.Add(chartTraderAcc);

			foreach (Account acc in Account.All)
			{
				if (active.Any(a => string.Equals(a.Name, acc.Name, StringComparison.Ordinal))) continue;
				if ((preferPosition && HasActivePosition(acc)) || (preferOrders && HasWorkingOrders(acc)))
					active.Add(acc);
			}
			if (active.Count > 0) return active;
			if (selected.Count > 0) return selected;
			Account fallback = PickDefaultAccount();
			if (fallback != null) active.Add(fallback);
			return active;
		}

		private void CaptureSelectedAccounts()
		{
			if (accountList == null || accountList.Children.Count == 0) return;
			savedAccountNames.Clear();
			foreach (object child in accountList.Children)
			{
				CheckBox box = child as CheckBox;
				string name = box == null ? null : box.Content as string;
				if (box != null && box.IsChecked == true && !string.IsNullOrEmpty(name))
					savedAccountNames.Add(name);
			}
			hasSavedAccounts = true;
			if (Instrument != null)
			{
				lock (Managers)
				{
					SavedAccountsByInstrument[Instrument.FullName] = new HashSet<string>(savedAccountNames, StringComparer.OrdinalIgnoreCase);
				}
			}
		}

		private void RebuildAccounts()
		{
			accountList.Children.Clear();
			bool useSaved = hasSavedAccounts;
			int matchedSaved = 0;
			if (useSaved && savedAccountNames.Count > 0)
			{
				foreach (Account account in Account.All)
					if (savedAccountNames.Contains(account.Name)) matchedSaved++;
			}
			bool fallbackToDefault = !useSaved || (savedAccountNames.Count > 0 && matchedSaved == 0);
			Account defaultAccount = fallbackToDefault ? PickDefaultAccount() : null;
			string defaultName = defaultAccount == null ? "" : defaultAccount.Name;
			foreach (Account account in Account.All)
			{
				bool check = fallbackToDefault
					? string.Equals(account.Name, defaultName, StringComparison.OrdinalIgnoreCase)
					: savedAccountNames.Contains(account.Name);
				CheckBox box = new CheckBox
				{
					Content = account.Name,
					Foreground = Brushes.Black,
					Background = Brushes.White,
					FontWeight = FontWeights.SemiBold,
					FontSize = 12,
					Cursor = Cursors.Hand,
					Template = BuildCheckBoxTemplate(),
					IsChecked = check,
					Margin = new Thickness(0, 4, 0, 4)
				};
				box.Checked += delegate
				{
					if (isBuildingPanel) return;
					CaptureSelectedAccounts();
					SaveSettings();
					SyncStopParams();
					RefreshProjection();
					ScheduleChartLines();
				};
				box.Unchecked += delegate
				{
					if (isBuildingPanel) return;
					CaptureSelectedAccounts();
					SaveSettings();
					SyncStopParams();
					RefreshProjection();
					ScheduleChartLines();
				};
				accountList.Children.Add(box);
			}
		}

		private Account FindAccount(string name)
		{
			if (string.IsNullOrEmpty(name)) return null;
			foreach (Account account in Account.All)
				if (string.Equals(account.Name, name, StringComparison.Ordinal)) return account;
			return null;
		}

		private bool MatchesInstrument(Instrument candidate)
		{
			if (candidate == null || Instrument == null) return false;
			if (string.Equals(candidate.FullName, Instrument.FullName, StringComparison.OrdinalIgnoreCase))
				return true;
			if (candidate.MasterInstrument != null && Instrument.MasterInstrument != null
				&& string.Equals(candidate.MasterInstrument.Name, Instrument.MasterInstrument.Name, StringComparison.OrdinalIgnoreCase))
				return true;
			return false;
		}

		private Position FindPosition(Account account)
		{
			if (account == null) return null;
			Position fallback = null;
			foreach (Position position in account.Positions)
			{
				if (position.Instrument == null || position.MarketPosition == MarketPosition.Flat) continue;
				if (string.Equals(position.Instrument.FullName, Instrument.FullName, StringComparison.OrdinalIgnoreCase))
					return position;
				if (fallback == null && MatchesInstrument(position.Instrument))
					fallback = position;
			}
			return fallback;
		}

		private static int SignedQty(Position position)
		{
			if (position == null || position.MarketPosition == MarketPosition.Flat) return 0;
			return position.MarketPosition == MarketPosition.Long ? position.Quantity : -position.Quantity;
		}

		private int PendingCopy(Account account)
		{
			int qty = 0;
			foreach (Order order in Snapshot(account))
			{
				if (!MatchesInstrument(order.Instrument)) continue;
				if (order.Name != "RCC-COPY" || !IsWorking(order)) continue;
				if (order.OrderAction == OrderAction.Buy || order.OrderAction == OrderAction.BuyToCover) qty += order.Quantity;
				else qty -= order.Quantity;
			}
			return qty;
		}

		private List<Order> Snapshot(Account account)
		{
			List<Order> list = new List<Order>();
			if (account == null) return list;
			foreach (Order order in account.Orders) list.Add(order);
			return list;
		}

		private Order WorkingOrder(Account account, string name)
		{
			foreach (Order order in Snapshot(account))
				if (MatchesInstrument(order.Instrument) && order.Name == name && IsWorking(order))
					return order;
			return null;
		}

		private static bool IsCancelable(Order order)
		{
			if (order == null) return false;
			if (order.OrderState == OrderState.CancelPending || order.OrderState == OrderState.CancelSubmitted)
				return false;
			return IsWorking(order) || order.OrderState == OrderState.ChangePending || order.OrderState == OrderState.ChangeSubmitted;
		}

		private bool IsPendingEntryOrder(Order order, int signedPosition)
		{
			if (order == null || !MatchesInstrument(order.Instrument) || !IsCancelable(order)) return false;
			if (string.Equals(order.Name, "RCC-PEND", StringComparison.Ordinal)) return true;
			if (signedPosition == 0) return true;
			if (string.Equals(order.Name, "RCC-STOP", StringComparison.Ordinal) || string.Equals(order.Name, "RCC-TARGET", StringComparison.Ordinal))
				return false;
			if (IsExitAction(order.OrderAction, signedPosition) && (order.OrderType == OrderType.StopMarket || order.OrderType == OrderType.StopLimit || order.OrderType == OrderType.Limit))
				return false;
			return order.OrderType == OrderType.Limit || order.OrderType == OrderType.StopMarket || order.OrderType == OrderType.StopLimit;
		}

		private int CancelPendingEntries(Account account)
		{
			if (account == null) return 0;
			int signed = SignedQty(FindPosition(account));
			List<Order> batch = new List<Order>();
			foreach (Order order in Snapshot(account))
				if (IsPendingEntryOrder(order, signed))
					batch.Add(order);
			if (batch.Count > 0)
			{
				try
				{
					account.Cancel(batch.ToArray());
					Log("Canceladas " + batch.Count + " orden(es) en espera en " + account.Name + ".");
				}
				catch (Exception ex)
				{
					Log("Error al cancelar órdenes en espera en " + account.Name + ": " + ex.Message);
					return 0;
				}
			}
			return batch.Count;
		}

		private int CountPendingEntries(Account account)
		{
			if (account == null) return 0;
			int signed = SignedQty(FindPosition(account));
			int count = 0;
			foreach (Order order in Snapshot(account))
				if (IsPendingEntryOrder(order, signed)) count++;
			return count;
		}

		private int CancelNamed(Account account, string name)
		{
			List<Order> batch = new List<Order>();
			foreach (Order order in Snapshot(account))
				if (MatchesInstrument(order.Instrument) && order.Name == name && IsCancelable(order))
					batch.Add(order);
			if (batch.Count > 0)
			{
				try { account.Cancel(batch.ToArray()); }
				catch (Exception ex) { Log("Error cancelando " + name + ": " + ex.Message); }
			}
			return batch.Count;
		}

		private int CountNamed(Account account, string name)
		{
			int count = 0;
			foreach (Order order in Snapshot(account))
				if (MatchesInstrument(order.Instrument) && order.Name == name && IsWorking(order))
					count++;
			return count;
		}

		private static bool IsWorking(Order order)
		{
			return order.OrderState == OrderState.Working || order.OrderState == OrderState.Accepted || order.OrderState == OrderState.Submitted || order.OrderState == OrderState.TriggerPending || order.OrderState == OrderState.PartFilled;
		}

		private void ClaimManager()
		{
			lock (Managers)
			{
				TraderAssistant current;
				bool canTake = !ManagerByInstrument.TryGetValue(Instrument.FullName, out current)
					|| current == null
					|| current == this
					|| current.State == State.Terminated
					|| current.State == State.Finalized
					|| current.panel == null
					|| (ChartControl != null && current.ChartControl == ChartControl);
				if (canTake)
				{
					if (current != null && current != this) current.isManager = false;
					ManagerByInstrument[Instrument.FullName] = this;
					isManager = true;
				}
				else
				{
					isManager = false;
				}
			}
		}

		private void ReleaseManager()
		{
			lock (Managers)
			{
				TraderAssistant current;
				if (ManagerByInstrument.TryGetValue(Instrument.FullName, out current) && current == this)
					ManagerByInstrument.Remove(Instrument.FullName);
			}
		}

		private void Subscribe()
		{
			if (subscribed) return;
			foreach (Account account in Account.All)
			{
				account.ExecutionUpdate += OnExecution;
				account.OrderUpdate += OnOrderUpdate;
				account.PositionUpdate += OnPositionUpdate;
			}
			subscribed = true;
		}

		private void Unsubscribe()
		{
			if (!subscribed) return;
			foreach (Account account in Account.All)
			{
				account.ExecutionUpdate -= OnExecution;
				account.OrderUpdate -= OnOrderUpdate;
				account.PositionUpdate -= OnPositionUpdate;
			}
			subscribed = false;
		}

		private void SetStatus(string text)
		{
			statusText = text ?? "";
			Log(statusText);
			if (statusLine != null) statusLine.Text = statusText;
		}

		private void ReadBoxes()
		{
			userStopPoints = ParseInt(stopBox, 40);
		}

		private void ApplyLoadedBoxes()
		{
			ApplyText(qtyBox, "qty");
			ApplyText(riskBox, "risk");
			ApplyText(stopBox, "stop");
			ApplyText(rrBox, "rr");
			ApplyText(distanceBox, "distance");
			ApplyText(resetBox, "reset");
			ApplyText(lossBox, "loss");
			ApplyText(goalBox, "goal");
			ApplyText(maxOrderBox, "maxOrder");
			ApplyText(maxPosBox, "maxPos");
			ApplyText(beTriggerBox, "beTrigger");
			ApplyText(beOffsetBox, "beOffset");
			ApplyText(trailStartBox, "trailStart");
			ApplyText(trailDistBox, "trailDist");
			ApplyText(trailStepBox, "trailStep");
			if (sizeModeButton != null) sizeModeButton.Content = sizeByRisk ? "Modo: Riesgo por porcentaje" : "Modo: Cantidad fija";
			if (targetButton != null) targetButton.Content = targetOn ? "Objetivo activo" : "Sin objetivo";
			if (beButton != null) beButton.Content = beOn ? "Break even automatico" : "Break even apagado";
			if (trailButton != null) trailButton.Content = trailOn ? "Trailing automatico" : "Trailing apagado";
			if (limitsButton != null) limitsButton.Content = limitsOn ? "Limites activos" : "Limites apagados";
			if (closeModeButton != null) closeModeButton.Content = flattenOnLock ? "Cierra todo al saltar" : "Solo bloquea";
			if (pendingModeButton != null) pendingModeButton.Content = pendingByPrice ? "Precio exacto" : "Distancia en puntos";
		}

		private void ApplyText(TextBox box, string key)
		{
			string value;
			if (box == null) return;
			if (loadedText.TryGetValue(key, out value) && value.Length > 0) box.Text = value;
			box.TextChanged += delegate
			{
				SyncStopParams();
				RefreshProjection();
				ScheduleChartLines();
			};
			box.LostFocus += delegate
			{
				SaveSettings();
				SyncStopParams();
				RefreshProjection();
				WatchProtection();
				ScheduleChartLines();
			};
		}

		private string DataFolder()
		{
			string root = Path.Combine(Globals.UserDataDir, "TraderAssistant");
			Directory.CreateDirectory(root);
			return root;
		}

		private void EnsureFolder() { DataFolder(); }

		private string SettingsPath()
		{
			string safe = string.Join("_", Instrument.FullName.Split(Path.GetInvalidFileNameChars()));
			return Path.Combine(DataFolder(), "settings_" + safe + ".ini");
		}

		private void DeleteSettings()
		{
			if (File.Exists(SettingsPath())) File.Delete(SettingsPath());
			savedAccountNames.Clear();
			hasSavedAccounts = false;
			if (Instrument != null)
			{
				lock (Managers)
				{
					SavedAccountsByInstrument.Remove(Instrument.FullName);
				}
			}
		}

		private void LoadSettings()
		{
			savedAccountNames.Clear();
			hasSavedAccounts = false;
			if (File.Exists(SettingsPath()))
			{
				foreach (string line in File.ReadAllLines(SettingsPath()))
				{
					int cut = line.IndexOf('=');
					if (cut < 1) continue;
					string key = line.Substring(0, cut);
					string value = line.Substring(cut + 1);
					if (key == "sizeByRisk") sizeByRisk = value == "1";
					else if (key == "targetOn") targetOn = value == "1";
					else if (key == "beOn") beOn = value == "1";
					else if (key == "trailOn") trailOn = value == "1";
					else if (key == "limitsOn") limitsOn = value == "1";
					else if (key == "flattenOnLock") flattenOnLock = value == "1";
					else if (key == "pendingByPrice") pendingByPrice = value == "1";
					else if (key == "hasSavedAccounts") hasSavedAccounts = value == "1";
					else if (key == "selectedAccounts")
					{
						savedAccountNames.Clear();
						foreach (string raw in value.Split('|'))
						{
							string accName = raw.Trim();
							if (accName.Length > 0) savedAccountNames.Add(accName);
						}
						if (savedAccountNames.Count > 0) hasSavedAccounts = true;
					}
					else if (key == "panelLeft")
					{
						double parsedLeft;
						if (double.TryParse(value, NumberStyles.Float, CultureInfo.InvariantCulture, out parsedLeft) && parsedLeft >= 0)
							savedPanelLeft = parsedLeft;
					}
					else if (key == "panelTop")
					{
						double parsedTop;
						if (double.TryParse(value, NumberStyles.Float, CultureInfo.InvariantCulture, out parsedTop) && parsedTop >= 0)
							savedPanelTop = parsedTop;
					}
					else if (key == "lockUntil") DateTime.TryParse(value, CultureInfo.InvariantCulture, DateTimeStyles.RoundtripKind, out lockUntil);
					else if (IsBoxKey(key)) loadedText[key] = value.Length > 32 ? value.Substring(0, 32) : value;
				}
			}
			if (Instrument != null)
			{
				lock (Managers)
				{
					HashSet<string> cached;
					if (SavedAccountsByInstrument.TryGetValue(Instrument.FullName, out cached) && cached != null)
					{
						savedAccountNames.Clear();
						foreach (string accName in cached) savedAccountNames.Add(accName);
						hasSavedAccounts = true;
					}
				}
			}
		}

		private void SaveSettings()
		{
			if (isBuildingPanel) return;
			try
			{
				if (accountList != null && accountList.Children.Count > 0)
					CaptureSelectedAccounts();
				if (panel != null)
				{
					savedPanelLeft = Math.Max(0, panel.Margin.Left);
					savedPanelTop = Math.Max(0, panel.Margin.Top);
				}
				string accountsJoined = string.Join("|", savedAccountNames.Select(a => a.Replace("|", "").Replace("\r", "").Replace("\n", "").Trim()).Where(a => a.Length > 0).ToArray());
				File.WriteAllLines(SettingsPath(), new[]
				{
					"sizeByRisk=" + (sizeByRisk ? "1" : "0"),
					"targetOn=" + (targetOn ? "1" : "0"),
					"beOn=" + (beOn ? "1" : "0"),
					"trailOn=" + (trailOn ? "1" : "0"),
					"limitsOn=" + (limitsOn ? "1" : "0"),
					"flattenOnLock=" + (flattenOnLock ? "1" : "0"),
					"pendingByPrice=" + (pendingByPrice ? "1" : "0"),
					"hasSavedAccounts=" + (hasSavedAccounts ? "1" : "0"),
					"selectedAccounts=" + accountsJoined,
					"panelLeft=" + savedPanelLeft.ToString("0.#", CultureInfo.InvariantCulture),
					"panelTop=" + savedPanelTop.ToString("0.#", CultureInfo.InvariantCulture),
					"lockUntil=" + lockUntil.ToString("o", CultureInfo.InvariantCulture),
					BoxLine("qty", qtyBox),
					BoxLine("risk", riskBox),
					BoxLine("stop", stopBox),
					BoxLine("rr", rrBox),
					BoxLine("distance", distanceBox),
					BoxLine("reset", resetBox),
					BoxLine("loss", lossBox),
					BoxLine("goal", goalBox),
					BoxLine("maxOrder", maxOrderBox),
					BoxLine("maxPos", maxPosBox),
					BoxLine("beTrigger", beTriggerBox),
					BoxLine("beOffset", beOffsetBox),
					BoxLine("trailStart", trailStartBox),
					BoxLine("trailDist", trailDistBox),
					BoxLine("trailStep", trailStepBox)
				});
			}
			catch (Exception ex) { Log(ex.Message); }
		}

		private void Log(string message)
		{
			try
			{
				string path = Path.Combine(DataFolder(), "eventos_" + DateTime.Now.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture) + ".log");
				File.AppendAllText(path, DateTime.Now.ToString("HH:mm:ss", CultureInfo.InvariantCulture) + " " + message + Environment.NewLine, Encoding.UTF8);
			}
			catch (Exception) { }
		}

		private static bool IsBoxKey(string key)
		{
			return key == "qty" || key == "risk" || key == "stop" || key == "rr" || key == "distance" || key == "reset"
				|| key == "loss" || key == "goal" || key == "maxOrder" || key == "maxPos"
				|| key == "beTrigger" || key == "beOffset" || key == "trailStart" || key == "trailDist" || key == "trailStep";
		}

		private static string BoxLine(string key, TextBox box)
		{
			string text = box == null ? "" : (box.Text ?? "");
			text = text.Replace("\r", "").Replace("\n", "").Trim();
			if (text.Length > 32) text = text.Substring(0, 32);
			return key + "=" + text;
		}

		private static int ParseInt(TextBox box, int fallback)
		{
			int value;
			if (box != null && int.TryParse((box.Text ?? "").Trim(), NumberStyles.Integer, CultureInfo.InvariantCulture, out value))
				return value;
			return fallback;
		}

		private static double ParseDouble(TextBox box, double fallback)
		{
			double value;
			if (box != null && double.TryParse((box.Text ?? "").Trim().Replace(',', '.'), NumberStyles.Float, CultureInfo.InvariantCulture, out value))
				return value;
			return fallback;
		}

		private static string Csv(string value)
		{
			return (value ?? "").Replace(",", " ");
		}

		private static void ApplyLightTheme(FrameworkElement root)
		{
			FontFamily font = new FontFamily("Segoe UI");
			TextElement.SetForeground(root, Brushes.Black);
			TextElement.SetFontFamily(root, font);

			Style textStyle = new Style(typeof(TextBlock));
			textStyle.Setters.Add(new Setter(TextBlock.ForegroundProperty, Brushes.Black));
			textStyle.Setters.Add(new Setter(TextBlock.FontFamilyProperty, font));
			root.Resources[typeof(TextBlock)] = textStyle;

			Style buttonStyle = new Style(typeof(Button));
			buttonStyle.Setters.Add(new Setter(Control.FontFamilyProperty, font));
			buttonStyle.Setters.Add(new Setter(Control.TemplateProperty, BuildButtonTemplate()));
			root.Resources[typeof(Button)] = buttonStyle;

			Style textBoxStyle = new Style(typeof(TextBox));
			textBoxStyle.Setters.Add(new Setter(Control.BackgroundProperty, Brushes.White));
			textBoxStyle.Setters.Add(new Setter(Control.ForegroundProperty, Brushes.Black));
			textBoxStyle.Setters.Add(new Setter(Control.FontFamilyProperty, font));
			textBoxStyle.Setters.Add(new Setter(Control.TemplateProperty, BuildTextBoxTemplate()));
			root.Resources[typeof(TextBox)] = textBoxStyle;

			Style checkStyle = new Style(typeof(CheckBox));
			checkStyle.Setters.Add(new Setter(Control.ForegroundProperty, Brushes.Black));
			checkStyle.Setters.Add(new Setter(Control.FontFamilyProperty, font));
			checkStyle.Setters.Add(new Setter(Control.TemplateProperty, BuildCheckBoxTemplate()));
			root.Resources[typeof(CheckBox)] = checkStyle;
		}

		private static ControlTemplate BuildButtonTemplate()
		{
			ControlTemplate tpl = new ControlTemplate(typeof(Button));
			FrameworkElementFactory border = new FrameworkElementFactory(typeof(Border));
			border.Name = "BtnBorder";
			border.SetValue(Border.BackgroundProperty, new TemplateBindingExtension(Control.BackgroundProperty));
			border.SetValue(Border.BorderBrushProperty, new TemplateBindingExtension(Control.BorderBrushProperty));
			border.SetValue(Border.BorderThicknessProperty, new TemplateBindingExtension(Control.BorderThicknessProperty));
			border.SetValue(Border.CornerRadiusProperty, new CornerRadius(6));
			border.SetValue(Border.PaddingProperty, new TemplateBindingExtension(Control.PaddingProperty));
			border.SetValue(UIElement.SnapsToDevicePixelsProperty, true);

			FrameworkElementFactory cp = new FrameworkElementFactory(typeof(ContentPresenter));
			cp.SetValue(FrameworkElement.HorizontalAlignmentProperty, HorizontalAlignment.Center);
			cp.SetValue(FrameworkElement.VerticalAlignmentProperty, VerticalAlignment.Center);
			cp.SetValue(TextElement.ForegroundProperty, new TemplateBindingExtension(Control.ForegroundProperty));
			border.AppendChild(cp);
			tpl.VisualTree = border;

			Trigger hover = new Trigger { Property = UIElement.IsMouseOverProperty, Value = true };
			hover.Setters.Add(new Setter(UIElement.OpacityProperty, 0.88, "BtnBorder"));
			tpl.Triggers.Add(hover);

			Trigger pressed = new Trigger { Property = Button.IsPressedProperty, Value = true };
			pressed.Setters.Add(new Setter(UIElement.OpacityProperty, 0.76, "BtnBorder"));
			tpl.Triggers.Add(pressed);

			Trigger disabled = new Trigger { Property = UIElement.IsEnabledProperty, Value = false };
			disabled.Setters.Add(new Setter(UIElement.OpacityProperty, 0.45, "BtnBorder"));
			tpl.Triggers.Add(disabled);

			return tpl;
		}

		private static ControlTemplate BuildTextBoxTemplate()
		{
			ControlTemplate tpl = new ControlTemplate(typeof(TextBox));
			FrameworkElementFactory border = new FrameworkElementFactory(typeof(Border));
			border.Name = "BoxBorder";
			border.SetValue(Border.BackgroundProperty, new TemplateBindingExtension(Control.BackgroundProperty));
			border.SetValue(Border.BorderBrushProperty, new TemplateBindingExtension(Control.BorderBrushProperty));
			border.SetValue(Border.BorderThicknessProperty, new TemplateBindingExtension(Control.BorderThicknessProperty));
			border.SetValue(Border.CornerRadiusProperty, new CornerRadius(6));
			border.SetValue(Border.PaddingProperty, new TemplateBindingExtension(Control.PaddingProperty));
			border.SetValue(UIElement.SnapsToDevicePixelsProperty, true);

			FrameworkElementFactory host = new FrameworkElementFactory(typeof(ScrollViewer));
			host.Name = "PART_ContentHost";
			host.SetValue(Control.BackgroundProperty, Brushes.White);
			host.SetValue(Control.ForegroundProperty, Brushes.Black);
			host.SetValue(UIElement.FocusableProperty, false);
			host.SetValue(ScrollViewer.HorizontalScrollBarVisibilityProperty, ScrollBarVisibility.Hidden);
			host.SetValue(ScrollViewer.VerticalScrollBarVisibilityProperty, ScrollBarVisibility.Hidden);
			host.SetValue(FrameworkElement.VerticalAlignmentProperty, VerticalAlignment.Center);
			host.SetValue(FrameworkElement.MarginProperty, new Thickness(0));
			border.AppendChild(host);
			tpl.VisualTree = border;

			Trigger focused = new Trigger { Property = UIElement.IsKeyboardFocusedProperty, Value = true };
			focused.Setters.Add(new Setter(Border.BorderBrushProperty, Brushes.Black, "BoxBorder"));
			focused.Setters.Add(new Setter(Border.BorderThicknessProperty, new Thickness(1.5), "BoxBorder"));
			tpl.Triggers.Add(focused);

			Trigger disabled = new Trigger { Property = UIElement.IsEnabledProperty, Value = false };
			disabled.Setters.Add(new Setter(UIElement.OpacityProperty, 0.55, "BoxBorder"));
			tpl.Triggers.Add(disabled);

			return tpl;
		}

		private static ControlTemplate BuildCheckBoxTemplate()
		{
			ControlTemplate tpl = new ControlTemplate(typeof(CheckBox));
			FrameworkElementFactory row = new FrameworkElementFactory(typeof(StackPanel));
			row.SetValue(StackPanel.OrientationProperty, Orientation.Horizontal);
			row.SetValue(FrameworkElement.VerticalAlignmentProperty, VerticalAlignment.Center);

			FrameworkElementFactory square = new FrameworkElementFactory(typeof(Border));
			square.Name = "CheckSquare";
			square.SetValue(FrameworkElement.WidthProperty, 16.0);
			square.SetValue(FrameworkElement.HeightProperty, 16.0);
			square.SetValue(Border.BackgroundProperty, Brushes.White);
			square.SetValue(Border.BorderBrushProperty, Brushes.Black);
			square.SetValue(Border.BorderThicknessProperty, new Thickness(1.5));
			square.SetValue(Border.CornerRadiusProperty, new CornerRadius(4));
			square.SetValue(FrameworkElement.MarginProperty, new Thickness(0, 0, 8, 0));
			square.SetValue(FrameworkElement.VerticalAlignmentProperty, VerticalAlignment.Center);

			FrameworkElementFactory mark = new FrameworkElementFactory(typeof(TextBlock));
			mark.Name = "CheckMark";
			mark.SetValue(TextBlock.TextProperty, "✓");
			mark.SetValue(TextBlock.ForegroundProperty, Brushes.White);
			mark.SetValue(TextBlock.FontWeightProperty, FontWeights.Bold);
			mark.SetValue(TextBlock.FontSizeProperty, 11.0);
			mark.SetValue(FrameworkElement.HorizontalAlignmentProperty, HorizontalAlignment.Center);
			mark.SetValue(FrameworkElement.VerticalAlignmentProperty, VerticalAlignment.Center);
			mark.SetValue(UIElement.VisibilityProperty, Visibility.Collapsed);
			square.AppendChild(mark);

			FrameworkElementFactory cp = new FrameworkElementFactory(typeof(ContentPresenter));
			cp.SetValue(FrameworkElement.VerticalAlignmentProperty, VerticalAlignment.Center);
			cp.SetValue(TextElement.ForegroundProperty, Brushes.Black);

			row.AppendChild(square);
			row.AppendChild(cp);
			tpl.VisualTree = row;

			Trigger isChecked = new Trigger { Property = CheckBox.IsCheckedProperty, Value = true };
			isChecked.Setters.Add(new Setter(Border.BackgroundProperty, Brushes.Black, "CheckSquare"));
			isChecked.Setters.Add(new Setter(UIElement.VisibilityProperty, Visibility.Visible, "CheckMark"));
			tpl.Triggers.Add(isChecked);

			return tpl;
		}

		private static Button ActionButton(string text, Color color)
		{
			return new Button
			{
				Content = text,
				Height = 42,
				Margin = new Thickness(0, 0, 0, 6),
				Padding = new Thickness(10, 0, 10, 0),
				Background = new SolidColorBrush(color),
				Foreground = Brushes.White,
				BorderBrush = new SolidColorBrush(color),
				BorderThickness = new Thickness(1),
				FontSize = 13.5,
				FontWeight = FontWeights.Bold,
				Cursor = Cursors.Hand,
				Template = BuildButtonTemplate(),
				HorizontalAlignment = HorizontalAlignment.Stretch
			};
		}

		private static Button SmallButton(string text)
		{
			return new Button
			{
				Content = text,
				Height = 34,
				Margin = new Thickness(0, 0, 0, 6),
				Padding = new Thickness(8, 0, 8, 0),
				Background = new SolidColorBrush(Color.FromRgb(244, 244, 245)),
				Foreground = Brushes.Black,
				BorderBrush = new SolidColorBrush(Color.FromRgb(212, 212, 216)),
				BorderThickness = new Thickness(1),
				FontSize = 12,
				FontWeight = FontWeights.SemiBold,
				Cursor = Cursors.Hand,
				Template = BuildButtonTemplate(),
				HorizontalAlignment = HorizontalAlignment.Stretch
			};
		}

		private static Button ToggleButton(string text)
		{
			return new Button
			{
				Content = text,
				Height = 34,
				Margin = new Thickness(0, 0, 0, 8),
				Padding = new Thickness(10, 0, 10, 0),
				Background = new SolidColorBrush(Color.FromRgb(244, 244, 245)),
				Foreground = Brushes.Black,
				BorderBrush = Brushes.Black,
				BorderThickness = new Thickness(1),
				FontSize = 12,
				FontWeight = FontWeights.Bold,
				Cursor = Cursors.Hand,
				Template = BuildButtonTemplate(),
				HorizontalAlignment = HorizontalAlignment.Stretch
			};
		}

		private TextBox NumBox(string value, bool allowDecimal, bool allowColon)
		{
			TextBox box = new TextBox
			{
				Text = value,
				Height = 32,
				Margin = new Thickness(0),
				Padding = new Thickness(8, 4, 8, 4),
				Background = Brushes.White,
				Foreground = Brushes.Black,
				CaretBrush = Brushes.Black,
				BorderBrush = new SolidColorBrush(Color.FromRgb(161, 161, 170)),
				BorderThickness = new Thickness(1),
				FontSize = 13,
				FontWeight = FontWeights.SemiBold,
				Template = BuildTextBoxTemplate(),
				VerticalContentAlignment = VerticalAlignment.Center
			};
			// Inserta digitos en PreviewKeyDown para que NinjaTrader 8 permita escribir en el panel sin abrir "Press esc to cancel".
			box.PreviewMouseLeftButtonDown += delegate(object s, MouseButtonEventArgs e)
			{
				TextBox tb = s as TextBox;
				if (tb != null && !tb.IsKeyboardFocusWithin)
				{
					tb.Focus();
					Keyboard.Focus(tb);
					tb.SelectAll();
					e.Handled = true;
				}
			};
			box.PreviewKeyDown += delegate(object s, KeyEventArgs e)
			{
				TextBox tb = s as TextBox;
				if (tb != null) HandleNumKey(tb, e, allowDecimal, allowColon);
			};
			box.PreviewTextInput += delegate(object s, TextCompositionEventArgs e) { e.Handled = true; };
			box.KeyDown += delegate(object s, KeyEventArgs e)
			{
				if ((Keyboard.Modifiers & ModifierKeys.Control) == 0) e.Handled = true;
			};
			box.KeyUp += delegate(object s, KeyEventArgs e)
			{
				if ((Keyboard.Modifiers & ModifierKeys.Control) == 0) e.Handled = true;
			};
			box.TextInput += delegate(object s, TextCompositionEventArgs e) { e.Handled = true; };
			return box;
		}

		private void HandleNumKey(TextBox tb, KeyEventArgs e, bool allowDecimal, bool allowColon)
		{
			ModifierKeys mods = Keyboard.Modifiers;
			bool ctrl = (mods & ModifierKeys.Control) != 0;
			bool shift = (mods & ModifierKeys.Shift) != 0;
			Key key = e.Key;

			if (key == Key.LeftShift || key == Key.RightShift || key == Key.LeftCtrl || key == Key.RightCtrl || key == Key.LeftAlt || key == Key.RightAlt || key == Key.Tab)
				return;

			if (ctrl)
			{
				if (key == Key.A) { tb.SelectAll(); e.Handled = true; return; }
				if (key == Key.C || key == Key.V || key == Key.X) return;
			}

			if (key == Key.Escape)
			{
				Keyboard.ClearFocus();
				e.Handled = true;
				return;
			}
			if (key == Key.Enter || key == Key.Return)
			{
				SaveSettings();
				RefreshProjection();
				Keyboard.ClearFocus();
				e.Handled = true;
				return;
			}

			string text = tb.Text ?? "";
			int start = Math.Max(0, Math.Min(tb.SelectionStart, text.Length));
			int len = Math.Max(0, Math.Min(tb.SelectionLength, text.Length - start));

			if (key == Key.Left)
			{
				int pos = len > 0 ? start : Math.Max(0, start - 1);
				tb.Select(pos, 0);
				e.Handled = true;
				return;
			}
			if (key == Key.Right)
			{
				int pos = len > 0 ? start + len : Math.Min(text.Length, start + 1);
				tb.Select(pos, 0);
				e.Handled = true;
				return;
			}
			if (key == Key.Home) { tb.Select(0, 0); e.Handled = true; return; }
			if (key == Key.End) { tb.Select(text.Length, 0); e.Handled = true; return; }

			if (key == Key.Back)
			{
				if (len > 0) { tb.Text = text.Remove(start, len); tb.Select(start, 0); }
				else if (start > 0) { tb.Text = text.Remove(start - 1, 1); tb.Select(start - 1, 0); }
				e.Handled = true;
				return;
			}
			if (key == Key.Delete)
			{
				if (len > 0) { tb.Text = text.Remove(start, len); tb.Select(start, 0); }
				else if (start < text.Length) { tb.Text = text.Remove(start, 1); tb.Select(start, 0); }
				e.Handled = true;
				return;
			}

			if (!shift && key >= Key.D0 && key <= Key.D9)
			{
				InsertChar(tb, (char)('0' + (key - Key.D0)));
				e.Handled = true;
				return;
			}
			if (key >= Key.NumPad0 && key <= Key.NumPad9)
			{
				InsertChar(tb, (char)('0' + (key - Key.NumPad0)));
				e.Handled = true;
				return;
			}
			if (allowDecimal && (key == Key.Decimal || (!shift && (key == Key.OemPeriod || key == Key.OemComma))))
			{
				string remaining = text.Remove(start, len);
				if (remaining.IndexOf('.') < 0) InsertChar(tb, '.');
				e.Handled = true;
				return;
			}
			if (allowColon && (key == Key.Oem1 || (shift && key == Key.OemPeriod)))
			{
				string remaining = text.Remove(start, len);
				if (remaining.IndexOf(':') < 0) InsertChar(tb, ':');
				e.Handled = true;
				return;
			}

			e.Handled = true;
		}

		private static void InsertChar(TextBox tb, char ch)
		{
			string text = tb.Text ?? "";
			int start = Math.Max(0, Math.Min(tb.SelectionStart, text.Length));
			int len = Math.Max(0, Math.Min(tb.SelectionLength, text.Length - start));
			string next = text.Remove(start, len).Insert(start, ch.ToString());
			if (next.Length > 16) return;
			tb.Text = next;
			tb.Select(start + 1, 0);
		}

		private UIElement FieldWithDropdown(string label, TextBox box, params string[] presets)
		{
			StackPanel wrapper = new StackPanel { Margin = new Thickness(0, 0, 0, 8) };
			wrapper.Children.Add(new TextBlock { Text = label, Foreground = Brushes.Black, FontSize = 11.5, FontWeight = FontWeights.SemiBold, Margin = new Thickness(0, 0, 0, 2) });

			Grid inputRow = new Grid();
			inputRow.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
			inputRow.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });

			Button dropBtn = new Button
			{
				Content = "▾",
				Width = 28,
				Height = 32,
				Margin = new Thickness(4, 0, 0, 0),
				Padding = new Thickness(0),
				Background = new SolidColorBrush(Color.FromRgb(244, 244, 245)),
				Foreground = Brushes.Black,
				BorderBrush = new SolidColorBrush(Color.FromRgb(161, 161, 170)),
				BorderThickness = new Thickness(1),
				FontSize = 12,
				FontWeight = FontWeights.Bold,
				Cursor = Cursors.Hand,
				Template = BuildButtonTemplate()
			};
			Grid.SetColumn(box, 0);
			Grid.SetColumn(dropBtn, 1);
			inputRow.Children.Add(box);
			inputRow.Children.Add(dropBtn);
			wrapper.Children.Add(inputRow);

			WrapPanel optionsPanel = new WrapPanel();
			Border dropdownBox = new Border
			{
				Background = Brushes.White,
				BorderBrush = Brushes.Black,
				BorderThickness = new Thickness(1),
				CornerRadius = new CornerRadius(6),
				Padding = new Thickness(4),
				Margin = new Thickness(0, 3, 0, 0),
				Visibility = Visibility.Collapsed,
				Child = optionsPanel
			};

			foreach (string preset in presets)
			{
				string choice = preset;
				Button opt = new Button
				{
					Content = choice,
					MinWidth = 40,
					Height = 26,
					Margin = new Thickness(2),
					Padding = new Thickness(6, 0, 6, 0),
					Background = new SolidColorBrush(Color.FromRgb(244, 244, 245)),
					Foreground = Brushes.Black,
					BorderBrush = new SolidColorBrush(Color.FromRgb(212, 212, 216)),
					BorderThickness = new Thickness(1),
					FontSize = 11.5,
					FontWeight = FontWeights.SemiBold,
					Cursor = Cursors.Hand,
					Template = BuildButtonTemplate()
				};
				opt.Click += delegate
				{
					box.Text = choice;
					box.Select(choice.Length, 0);
					dropdownBox.Visibility = Visibility.Collapsed;
					dropBtn.Content = "▾";
					if (activeDropdown == dropdownBox) { activeDropdown = null; activeDropButton = null; }
					SaveSettings();
					SyncStopParams();
					RefreshProjection();
					WatchProtection();
					ScheduleChartLines();
				};
				optionsPanel.Children.Add(opt);
			}

			dropBtn.Click += delegate
			{
				bool willOpen = dropdownBox.Visibility != Visibility.Visible;
				if (activeDropdown != null && activeDropdown != dropdownBox)
				{
					activeDropdown.Visibility = Visibility.Collapsed;
					if (activeDropButton != null) activeDropButton.Content = "▾";
				}
				dropdownBox.Visibility = willOpen ? Visibility.Visible : Visibility.Collapsed;
				dropBtn.Content = willOpen ? "▴" : "▾";
				activeDropdown = willOpen ? dropdownBox : null;
				activeDropButton = willOpen ? dropBtn : null;
			};

			wrapper.Children.Add(dropdownBox);
			return wrapper;
		}

		private static SolidColorBrush FreezeBrush(Color color)
		{
			SolidColorBrush brush = new SolidColorBrush(color);
			brush.Freeze();
			return brush;
		}

		private static Border InfoBox(UIElement content, Color bg)
		{
			return new Border
			{
				Background = new SolidColorBrush(bg),
				BorderBrush = new SolidColorBrush(Color.FromRgb(212, 212, 216)),
				BorderThickness = new Thickness(1),
				CornerRadius = new CornerRadius(8),
				Padding = new Thickness(10, 8, 10, 8),
				Margin = new Thickness(0, 2, 0, 8),
				Child = content
			};
		}

		private static Grid Row(params UIElement[] items)
		{
			Grid grid = new Grid();
			for (int i = 0; i < items.Length; i++)
			{
				grid.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
				FrameworkElement fe = items[i] as FrameworkElement;
				if (fe != null && i > 0)
					fe.Margin = new Thickness(fe.Margin.Left + 6, fe.Margin.Top, fe.Margin.Right, fe.Margin.Bottom);
				Grid.SetColumn(items[i], i);
				grid.Children.Add(items[i]);
			}
			return grid;
		}

		private static StackPanel StackOf(params UIElement[] items)
		{
			StackPanel stack = new StackPanel();
			foreach (UIElement item in items) stack.Children.Add(item);
			return stack;
		}

		private static Border Section(string title, UIElement body, bool expanded)
		{
			bool open = expanded;
			TextBlock arrow = new TextBlock
			{
				Text = open ? "▾" : "▸",
				Foreground = Brushes.Black,
				FontSize = 12,
				FontWeight = FontWeights.Bold,
				Margin = new Thickness(0, 0, 7, 0),
				VerticalAlignment = VerticalAlignment.Center
			};
			TextBlock label = new TextBlock
			{
				Text = title,
				Foreground = Brushes.Black,
				FontSize = 12.5,
				FontWeight = FontWeights.Bold,
				VerticalAlignment = VerticalAlignment.Center
			};
			Grid headerGrid = new Grid();
			headerGrid.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
			headerGrid.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
			Grid.SetColumn(arrow, 0);
			Grid.SetColumn(label, 1);
			headerGrid.Children.Add(arrow);
			headerGrid.Children.Add(label);

			Border headerBar = new Border
			{
				Background = new SolidColorBrush(Color.FromRgb(250, 250, 250)),
				CornerRadius = new CornerRadius(7),
				Padding = new Thickness(10, 7, 10, 7),
				Cursor = Cursors.Hand,
				Child = headerGrid
			};
			Border bodyBox = new Border
			{
				Background = Brushes.White,
				BorderBrush = new SolidColorBrush(Color.FromRgb(228, 228, 231)),
				BorderThickness = new Thickness(0, 1, 0, 0),
				CornerRadius = new CornerRadius(0, 0, 7, 7),
				Padding = new Thickness(10, 8, 10, 8),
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

			StackPanel container = new StackPanel();
			container.Children.Add(headerBar);
			container.Children.Add(bodyBox);
			return new Border
			{
				Background = new SolidColorBrush(Color.FromRgb(250, 250, 250)),
				BorderBrush = new SolidColorBrush(Color.FromRgb(228, 228, 231)),
				BorderThickness = new Thickness(1),
				CornerRadius = new CornerRadius(8),
				Margin = new Thickness(0, 0, 0, 8),
				Child = container
			};
		}

		#region Properties
		[NinjaScriptProperty]
		[Display(Name = "Mostrar el panel", GroupName = "General", Order = 1)]
		public bool MostrarPanel { get; set; }

		[NinjaScriptProperty]
		[Range(1, int.MaxValue)]
		[Display(Name = "Escalón de contratos en forex", GroupName = "General", Order = 2)]
		public int EscalonForex { get; set; }

		[NinjaScriptProperty]
		[Range(0, double.MaxValue)]
		[Display(Name = "Margen inicial por contrato", GroupName = "General", Order = 3)]
		public double MargenPorContrato { get; set; }

		[Browsable(false)]
		[XmlIgnore]
		public bool AtajosTeclado { get; set; }

		[NinjaScriptProperty]
		[Display(Name = "Volver a la configuracion inicial", GroupName = "General", Order = 5)]
		public bool VolverAInicio { get; set; }

		[NinjaScriptProperty]
		[Range(0, int.MaxValue)]
		[Display(Name = "Contratos por salida parcial", GroupName = "General", Order = 6)]
		public int ContratosSalidaParcial { get; set; }

		[NinjaScriptProperty]
		[Display(Name = "Exigir licencia", GroupName = "General", Order = 7)]
		public bool RequireLicense { get; set; }

		[NinjaScriptProperty]
		[Display(Name = "Activar salidas automaticas", GroupName = "Salidas automaticas", Order = 1)]
		public bool ActivarNiveles { get; set; }

		[NinjaScriptProperty]
		[Display(Name = "Medir los niveles en", GroupName = "Salidas automaticas", Order = 2)]
		public RccLevelUnit MedirNiveles { get; set; }

		[NinjaScriptProperty]
		[Display(Name = "Dejar siempre 1 corriendo", GroupName = "Salidas automaticas", Order = 3)]
		public bool DejarUnoCorriendo { get; set; }

		[NinjaScriptProperty]
		[Display(Name = "Stop a entrada tras el nivel 1", GroupName = "Salidas automaticas", Order = 4)]
		public bool StopAEntradaTrasNivel1 { get; set; }

		[NinjaScriptProperty]
		[Range(0, double.MaxValue)]
		[Display(Name = "Nivel 1 disparo", GroupName = "Salidas automaticas", Order = 5)]
		public double Nivel1Disparo { get; set; }

		[NinjaScriptProperty]
		[Range(0, int.MaxValue)]
		[Display(Name = "Nivel 1 contratos", GroupName = "Salidas automaticas", Order = 6)]
		public int Nivel1Contratos { get; set; }

		[NinjaScriptProperty]
		[Range(0, double.MaxValue)]
		[Display(Name = "Nivel 2 disparo", GroupName = "Salidas automaticas", Order = 7)]
		public double Nivel2Disparo { get; set; }

		[NinjaScriptProperty]
		[Range(0, int.MaxValue)]
		[Display(Name = "Nivel 2 contratos", GroupName = "Salidas automaticas", Order = 8)]
		public int Nivel2Contratos { get; set; }

		[NinjaScriptProperty]
		[Range(0, double.MaxValue)]
		[Display(Name = "Nivel 3 disparo", GroupName = "Salidas automaticas", Order = 9)]
		public double Nivel3Disparo { get; set; }

		[NinjaScriptProperty]
		[Range(0, int.MaxValue)]
		[Display(Name = "Nivel 3 contratos", GroupName = "Salidas automaticas", Order = 10)]
		public int Nivel3Contratos { get; set; }

		[NinjaScriptProperty]
		[Display(Name = "Activar copytrading", GroupName = "Copytrading", Order = 1)]
		public bool ActivarCopytrading { get; set; }

		[NinjaScriptProperty]
		[Display(Name = "Cuenta maestra", GroupName = "Copytrading", Order = 2)]
		public string CuentaMaestra { get; set; }

		[NinjaScriptProperty]
		[Display(Name = "Tamano de las seguidoras", GroupName = "Copytrading", Order = 3)]
		public RccCopySize TamanoSeguidoras { get; set; }

		[NinjaScriptProperty]
		[Display(Name = "Asignacion manual de contratos", GroupName = "Copytrading", Order = 4)]
		public string AsignacionManual { get; set; }

		[NinjaScriptProperty]
		[Display(Name = "Stop y objetivo de las seguidoras", GroupName = "Copytrading", Order = 5)]
		public RccCopyStop StopSeguidoras { get; set; }

		[NinjaScriptProperty]
		[Range(0, int.MaxValue)]
		[Display(Name = "Tope de contratos por seguidora", GroupName = "Copytrading", Order = 6)]
		public int TopeSeguidora { get; set; }

		[NinjaScriptProperty]
		[Display(Name = "Seguir las reducciones de la maestra", GroupName = "Copytrading", Order = 7)]
		public bool SeguirReducciones { get; set; }

		[NinjaScriptProperty]
		[Display(Name = "Stop limitado por el limite diario", GroupName = "Limite diario", Order = 1)]
		public bool StopLimitadoPorDia { get; set; }

		[NinjaScriptProperty]
		[Range(0, double.MaxValue)]
		[Display(Name = "Stop minimo aceptable (puntos)", GroupName = "Limite diario", Order = 2)]
		public double StopMinimoAceptable { get; set; }
		#endregion
	}

	internal struct RccSizeInput
	{
		public string Mode;
		public int Qty;
		public double Balance;
		public double RiskPct;
		public int StopPoints;
		public double PointValue;
		public double Rr;
		public bool Target;
		public bool Limits;
		public int MaxPerOrder;
		public int MaxPosition;
		public int OpenQty;
		public bool Forex;
		public int ForexStep;
		public double MarginPerContract;
		public double BuyingPower;
		public bool CapStop;
		public double MaxLoss;
		public double MinStop;
		public double DayPnl;
	}

	internal struct RccSizeResult
	{
		public int Contracts;
		public double RiskMoney;
		public double RewardMoney;
		public int StopPointsUsed;
		public bool Blocked;
		public string Reason;
		public List<string> Notes;
	}

	internal class RccFill
	{
		public string Time;
		public string Action;
		public int Qty;
		public double Price;
		public double Commission;
		public bool Buy;
	}

	internal static class RccMath
	{
		public static RccSizeResult Size(RccSizeInput input)
		{
			RccSizeResult result = new RccSizeResult { Notes = new List<string>(), StopPointsUsed = input.StopPoints };
			if (input.StopPoints < 1) return Block(result, "Define un stop mayor que 0 ticks.");
			if (!(input.PointValue > 0)) return Block(result, "El instrumento no reporta valor de tick.");
			int qty;
			if (input.Mode == "risk")
			{
				double money = input.Balance * input.RiskPct / 100.0;
				if (!(money > 0)) return Block(result, "El riesgo calculado es 0.");
				double per = input.StopPoints * input.PointValue;
				qty = (int)Math.Floor(money / per);
				if (qty < 1) return Block(result, "Ni 1 unidad cabe en el riesgo: $" + per.ToString("0.00", CultureInfo.InvariantCulture) + " por unidad supera el limite.");
			}
			else qty = input.Qty < 1 ? 1 : input.Qty;
			if (input.Forex)
			{
				int step = input.ForexStep < 1 ? 1000 : input.ForexStep;
				qty = qty / step * step;
				if (qty < 1) return Block(result, "Sin cantidad operable");
			}
			if (input.Limits && input.MaxPerOrder > 0 && qty > input.MaxPerOrder)
			{
				qty = input.MaxPerOrder;
				result.Notes.Add("Recortado al tope por orden (" + input.MaxPerOrder + ").");
			}
			if (input.Limits && input.MaxPosition > 0)
			{
				int room = input.MaxPosition - Math.Max(0, input.OpenQty);
				if (room < 1) return Block(result, "Ya estas en el tope de posicion (" + input.MaxPosition + ").");
				if (qty > room)
				{
					qty = room;
					result.Notes.Add("Recortado al tope de posicion (" + input.MaxPosition + ").");
				}
			}
			if (input.MarginPerContract > 0)
			{
				int room = (int)Math.Floor(input.BuyingPower / input.MarginPerContract);
				if (room < 1) return Block(result, "Margen insuficiente.");
				if (qty > room)
				{
					qty = room;
					result.Notes.Add("Recortado por margen disponible.");
				}
			}
			int stopUsed = input.StopPoints;
			if (input.Limits && input.CapStop && input.MaxLoss > 0)
			{
				double left = input.MaxLoss + Math.Min(input.DayPnl, 0);
				if (left <= 0) return Block(result, "Sin margen: ya agotaste el límite de pérdida del día.");
				int affordable = (int)Math.Floor(left / (input.PointValue * qty));
				double minStop = input.MinStop > 0 ? input.MinStop : input.StopPoints * 0.25;
				if (affordable < minStop) return Block(result, "Te quedan $" + left.ToString("0.00", CultureInfo.InvariantCulture) + " del límite diario: no dan ni para un stop de " + minStop.ToString(CultureInfo.InvariantCulture) + " puntos.");
				if (affordable < input.StopPoints)
				{
					stopUsed = affordable;
					result.Notes.Add("Stop ajustado a " + stopUsed + " puntos: te quedan $" + left.ToString("0.00", CultureInfo.InvariantCulture) + " del límite diario.");
				}
			}
			result.Contracts = qty;
			result.StopPointsUsed = stopUsed;
			result.RiskMoney = qty * stopUsed * input.PointValue;
			result.RewardMoney = input.Target ? qty * input.StopPoints * input.PointValue * input.Rr : 0;
			result.Blocked = false;
			return result;
		}

		private static RccSizeResult Block(RccSizeResult result, string reason)
		{
			result.Blocked = true;
			result.Reason = reason;
			result.Contracts = 0;
			return result;
		}
	}
}

#region NinjaScript generated code. Neither change nor remove.
namespace NinjaTrader.NinjaScript.Indicators
{
	public partial class Indicator : NinjaTrader.Gui.NinjaScript.IndicatorRenderBase
	{
		private TraderAssistant[] cacheTraderAssistant;
		public TraderAssistant TraderAssistant()
		{
			return TraderAssistant(Input);
		}

		public TraderAssistant TraderAssistant(ISeries<double> input)
		{
			if (cacheTraderAssistant != null)
				for (int idx = 0; idx < cacheTraderAssistant.Length; idx++)
					if (cacheTraderAssistant[idx] != null && cacheTraderAssistant[idx].EqualsInput(input))
						return cacheTraderAssistant[idx];
			return CacheIndicator<TraderAssistant>(new TraderAssistant(), input, ref cacheTraderAssistant);
		}
	}
}

namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns
{
	public partial class MarketAnalyzerColumn : MarketAnalyzerColumnBase
	{
		public Indicators.TraderAssistant TraderAssistant()
		{
			return indicator.TraderAssistant(Input);
		}

		public Indicators.TraderAssistant TraderAssistant(ISeries<double> input)
		{
			return indicator.TraderAssistant(input);
		}
	}
}

namespace NinjaTrader.NinjaScript.Strategies
{
	public partial class Strategy : NinjaTrader.Gui.NinjaScript.StrategyRenderBase
	{
		public Indicators.TraderAssistant TraderAssistant()
		{
			return indicator.TraderAssistant(Input);
		}

		public Indicators.TraderAssistant TraderAssistant(ISeries<double> input)
		{
			return indicator.TraderAssistant(input);
		}
	}
}
#endregion

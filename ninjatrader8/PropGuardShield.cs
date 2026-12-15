// PropGuard Shield para NinjaTrader 8.
// Escudo de Trailing Drawdown Dinamico, Psicologia Operativa (Anti-Overtrading / Anti-Revenge),
// Regla de Consistencia, Ventana Horaria y Filtro de Noticias Economicas (CPI, FOMC, NFP).
// Copia este archivo en Documentos\NinjaTrader 8\bin\Custom\Indicators\PropGuardShield.cs
// y compila con F5. Prueba siempre primero en simulacion (Sim101).
// RequireLicense esta en false por defecto para pruebas inmediatas; activala en true para exigir license.ini.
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
using NinjaTrader.Core;
using NinjaTrader.Data;
using NinjaTrader.Gui;
using NinjaTrader.Gui.Chart;
using NinjaTrader.Gui.Tools;
using NinjaTrader.NinjaScript;
#endregion

public enum PgsDrawdownMode { IntradiaVivo, FinDeDiaEOD }

namespace NinjaTrader.NinjaScript.Indicators
{
	public class PropGuardShield : Indicator
	{
		private static readonly object GuardLocks = new object();
		private static readonly Dictionary<string, PropGuardShield> GuardByInstrument = new Dictionary<string, PropGuardShield>();

		#region Variables de Estado y Persistencia
		private string dataFolder;
		private string licenseFile;
		private string settingsFile;
		private string logFile;
		private string newsFile;

		private bool isManager;
		private bool subscribed;
		private Account activeAccount;
		private DispatcherTimer uiTimer;

		// Licencia y Candado
		private string localHwid = "";
		private bool isLicensed;
		private string licenseStatusMsg = "";
		private bool isLocked;
		private string lockReason = "";
		private DateTime lockUntil = DateTime.MinValue;

		// Escudos de Supervivencia y Psicologia
		private double highWaterMark;
		private double currentEquity;
		private double drawdownFloor;
		private double drawdownBuffer;
		private double drawdownBufferPct = 100;
		private int tradesToday;
		private int consecutiveLosses;
		private DateTime cooldownUntil = DateTime.MinValue;
		private double totalProfitCycle;
		private double todayRealizedPnL;
		private double todayUnrealizedPnL;
		private double consistencyPct;
		private int blockedAttemptsToday;
		private string activeNewsAlert = "";
		private string statusMessage = "Escudos activos. Listo para vigilar la cuenta.";
		private string lastSessionDate = "";

		// Seguimiento de posicion por instrumento para detectar cierre de trade y racha
		private readonly Dictionary<string, int> lastPosQty = new Dictionary<string, int>();
		private readonly Dictionary<string, double> lastRealizedByAccount = new Dictionary<string, double>();
		private readonly List<PgsAuditEvent> auditEvents = new List<PgsAuditEvent>();
		private readonly List<PgsNewsItem> newsEvents = new List<PgsNewsItem>();
		private readonly Dictionary<string, string> loadedIni = new Dictionary<string, string>();
		private DateTime lastEnforcementUtc = DateTime.MinValue;
		private DateTime lastIniSaveUtc = DateTime.MinValue;

		// Controles WPF (inmunes al Dark Skin de NinjaTrader 8)
		private Grid panel;
		private Border redBanner;
		private TextBlock redBannerText;
		private TextBlock accountHeaderText;
		private TextBlock bufferValueText;
		private TextBlock hwmMetaText;
		private Border bufferBarFill;
		private TextBlock streakMetaText;
		private TextBlock cooldownMetaText;
		private TextBlock consistencyMetaText;
		private TextBlock sessionNewsMetaText;
		private TextBlock statusLineText;
		private TextBlock licenseLineText;
		private StackPanel accountListPanel;

		private TextBox ddMaxBox;
		private TextBox ddSafetyPctBox;
		private TextBox maxTradesBox;
		private TextBox maxLossesBox;
		private TextBox cooldownMinBox;
		private TextBox consistencyMaxBox;
		private TextBox sessionStartBox;
		private TextBox sessionEndBox;
		private TextBox newsWindowBox;

		private Button shieldMasterBtn;
		private Button ddModeBtn;
		private Button newsFilterBtn;
		private Button flattenOnBreachBtn;
		private Border activeDropdown;
		private Button activeDropButton;

		private bool shieldEnabled = true;
		private bool eodMode;
		private bool newsFilterEnabled = true;
		private bool flattenOnBreach = true;
		#endregion

		protected override void OnStateChange()
		{
			if (State == State.SetDefaults)
			{
				Name = "PropGuardShield";
				Description = "Escudo de Trailing Drawdown, Psicologia Operativa (Anti-Overtrading / Anti-Revenge), Consistencia y Noticias.";
				Calculate = Calculate.OnEachTick;
				IsOverlay = true;
				DisplayInDataBox = false;
				IsSuspendedWhileInactive = false;
				PaintPriceMarkers = false;

				MostrarPanel = true;
				CuentaObjetivo = "";
				ModoDrawdown = PgsDrawdownMode.IntradiaVivo;
				TrailingDrawdownMax = 2500;
				ColchonAlertaPct = 20;
				MaxTradesDia = 6;
				MaxPerdidasSeguidas = 3;
				MinutosCooldown = 15;
				ReglaConsistenciaPct = 35;
				GananciaCicloInicial = 0;
				HoraInicioSesion = "09:30";
				HoraFinSesion = "16:00";
				FiltroNoticiasActivo = true;
				MinutosAntesDespuesNoticia = 5;
				CerrarPosicionesAlBloquear = true;
				RequireLicense = false;
				PermitirSimSinLicencia = true;
				ClaveLicenciaSecreto = "HASHCOD-PGS-V1";
			}
			else if (State == State.Configure)
			{
				eodMode = ModoDrawdown == PgsDrawdownMode.FinDeDiaEOD;
				newsFilterEnabled = FiltroNoticiasActivo;
				flattenOnBreach = CerrarPosicionesAlBloquear;
			}
			else if (State == State.Realtime)
			{
				ClaimGuard();
				InitStoragePaths();
				ValidateLicense();
				LoadSettings();
				LoadNewsCalendar();
				SubscribeAccountEvents();
				if (ChartControl != null)
					ChartControl.Dispatcher.InvokeAsync(new Action(BuildPanel));
			}
			else if (State == State.Terminated)
			{
				SaveSettings();
				ReleaseGuard();
				UnsubscribeAccountEvents();
				if (ChartControl != null)
					ChartControl.Dispatcher.InvokeAsync(new Action(DestroyPanel));
			}
		}

		protected override void OnBarUpdate()
		{
			if (State != State.Realtime || !isManager) return;
			EvaluateAllShields(false);
		}

		#region Barra 1 - Licencia y HWID
		private void InitStoragePaths()
		{
			string docs = Environment.GetFolderPath(Environment.SpecialFolder.MyDocuments);
			dataFolder = Path.Combine(docs, "NinjaTrader 8", "PropGuardShield");
			Directory.CreateDirectory(dataFolder);
			licenseFile = Path.Combine(dataFolder, "license.ini");
			string instSafe = CleanFileName(Instrument != null ? Instrument.MasterInstrument.Name : "GLOBAL");
			settingsFile = Path.Combine(dataFolder, "settings_" + instSafe + ".ini");
			logFile = Path.Combine(dataFolder, "eventos_" + DateTime.Now.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture) + ".log");
			newsFile = Path.Combine(dataFolder, "news_calendar.csv");
			localHwid = ComputeHardwareId();

			if (!File.Exists(licenseFile))
			{
				string template = "# PropGuard Shield - Licencia global por HWID\r\n"
					+ "# Formato: key=AAAAMMDD-FIRMA (firma HMAC-SHA256 de HWID|AAAAMMDD)\r\n"
					+ "hwid=" + localHwid + "\r\n"
					+ "key=\r\n";
				File.WriteAllText(licenseFile, template, Encoding.UTF8);
			}
		}

		private static string ComputeHardwareId()
		{
			string raw = (Environment.MachineName ?? "PC") + "|" + (Environment.UserName ?? "USER") + "|PropGuardShield";
			using (SHA256 sha = SHA256.Create())
			{
				byte[] hash = sha.ComputeHash(Encoding.UTF8.GetBytes(raw));
				StringBuilder sb = new StringBuilder(16);
				for (int i = 0; i < 8; i++) sb.Append(hash[i].ToString("X2", CultureInfo.InvariantCulture));
				return sb.ToString();
			}
		}

		private string ComputeExpectedSignature(string hwid, string yyyymmdd)
		{
			string secret = string.IsNullOrWhiteSpace(ClaveLicenciaSecreto) ? "HASHCOD-PGS-V1" : ClaveLicenciaSecreto.Trim();
			using (HMACSHA256 hmac = new HMACSHA256(Encoding.UTF8.GetBytes(secret)))
			{
				byte[] sig = hmac.ComputeHash(Encoding.UTF8.GetBytes(hwid + "|" + yyyymmdd));
				StringBuilder sb = new StringBuilder(16);
				for (int i = 0; i < 8; i++) sb.Append(sig[i].ToString("X2", CultureInfo.InvariantCulture));
				return sb.ToString();
			}
		}

		private void ValidateLicense()
		{
			if (!RequireLicense)
			{
				isLicensed = true;
				licenseStatusMsg = "Licencia abierta (HWID " + localHwid + ")";
				return;
			}
			Account acc = ResolveAccount();
			bool isSim = acc != null && acc.Name.IndexOf("Sim", StringComparison.OrdinalIgnoreCase) >= 0;
			if (PermitirSimSinLicencia && isSim)
			{
				isLicensed = true;
				licenseStatusMsg = "Modo Sim activo (HWID " + localHwid + ")";
				return;
			}
			string key = "";
			try
			{
				if (File.Exists(licenseFile))
				{
					foreach (string line in File.ReadAllLines(licenseFile))
					{
						string trimmed = line.Trim();
						if (trimmed.StartsWith("key=", StringComparison.OrdinalIgnoreCase))
						{
							key = trimmed.Substring(4).Trim().ToUpperInvariant();
							break;
						}
					}
				}
			}
			catch (Exception ex)
			{
				isLicensed = false;
				licenseStatusMsg = "Error leyendo license.ini: " + ex.Message;
				return;
			}

			string[] parts = key.Split('-');
			DateTime expiry;
			if (parts.Length != 2 || parts[0].Length != 8 || !DateTime.TryParseExact(parts[0], "yyyyMMdd", CultureInfo.InvariantCulture, DateTimeStyles.None, out expiry))
			{
				isLicensed = false;
				licenseStatusMsg = "Sin licencia valida en PropGuardShield\\license.ini (HWID " + localHwid + ").";
				return;
			}
			if (DateTime.Today > expiry)
			{
				isLicensed = false;
				licenseStatusMsg = "Licencia vencida el " + expiry.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture) + ".";
				return;
			}
			string expected = ComputeExpectedSignature(localHwid, parts[0]);
			if (!FixedTimeEquals(expected, parts[1]))
			{
				isLicensed = false;
				licenseStatusMsg = "Firma de licencia invalida para HWID " + localHwid + ".";
				return;
			}
			isLicensed = true;
			licenseStatusMsg = "Licencia verificada hasta " + expiry.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);
		}

		private static bool FixedTimeEquals(string a, string b)
		{
			if (a == null || b == null || a.Length != b.Length) return false;
			int diff = 0;
			for (int i = 0; i < a.Length; i++) diff |= a[i] ^ b[i];
			return diff == 0;
		}
		#endregion

		#region Barra 2 - Panel WPF Flotante y Barra Roja
		private void BuildPanel()
		{
			if (!MostrarPanel || ChartControl == null || panel != null) return;
			panel = new Grid
			{
				HorizontalAlignment = HorizontalAlignment.Left,
				VerticalAlignment = VerticalAlignment.Top,
				Margin = new Thickness(ReadDoubleIni("panelLeft", 20), ReadDoubleIni("panelTop", 20), 0, 0),
				Width = 342
			};
			panel.Resources[typeof(TextBlock)] = BuildLightTextStyle();

			Border card = new Border
			{
				Background = Brushes.White,
				BorderBrush = Brushes.Black,
				BorderThickness = new Thickness(1.5),
				CornerRadius = new CornerRadius(12),
				Padding = new Thickness(12)
			};
			ApplyLightTheme(card);

			StackPanel body = new StackPanel();
			card.Child = body;
			panel.Children.Add(card);

			// Cabecera arrastrable
			Grid head = new Grid { Margin = new Thickness(0, 0, 0, 8), Cursor = Cursors.SizeAll };
			head.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
			head.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });

			StackPanel titleBlock = new StackPanel();
			titleBlock.Children.Add(new TextBlock
			{
				Text = "PropGuard Shield",
				Foreground = Brushes.Black,
				FontSize = 15,
				FontWeight = FontWeights.Bold
			});
			accountHeaderText = new TextBlock
			{
				Text = "Esperando cuenta...",
				Foreground = Brushes.Black,
				FontSize = 11.5,
				FontWeight = FontWeights.SemiBold
			};
			titleBlock.Children.Add(accountHeaderText);
			Grid.SetColumn(titleBlock, 0);
			head.Children.Add(titleBlock);

			Border badge = new Border
			{
				Background = Brushes.Black,
				CornerRadius = new CornerRadius(999),
				Padding = new Thickness(8, 3, 8, 3),
				VerticalAlignment = VerticalAlignment.Top,
				Child = new TextBlock
				{
					Text = "4 ESCUDOS",
					Foreground = Brushes.White,
					FontSize = 10,
					FontWeight = FontWeights.Bold
				}
			};
			Grid.SetColumn(badge, 1);
			head.Children.Add(badge);
			head.MouseLeftButtonDown += DragPanel;
			body.Children.Add(head);

			// Barra Roja de Bloqueo
			redBanner = new Border
			{
				Background = new SolidColorBrush(Color.FromRgb(185, 28, 28)),
				CornerRadius = new CornerRadius(8),
				Padding = new Thickness(10, 8, 10, 8),
				Margin = new Thickness(0, 0, 0, 8),
				Visibility = Visibility.Collapsed
			};
			redBannerText = new TextBlock
			{
				Text = "BLOQUEADO",
				Foreground = Brushes.White,
				FontSize = 12,
				FontWeight = FontWeights.Bold,
				TextWrapping = TextWrapping.Wrap
			};
			redBanner.Child = redBannerText;
			body.Children.Add(redBanner);

			// Tarjeta KPI de Trailing Drawdown en vivo
			Border kpiCard = new Border
			{
				Background = new SolidColorBrush(Color.FromRgb(250, 250, 250)),
				BorderBrush = new SolidColorBrush(Color.FromRgb(212, 212, 216)),
				BorderThickness = new Thickness(1),
				CornerRadius = new CornerRadius(8),
				Padding = new Thickness(10, 8, 10, 8),
				Margin = new Thickness(0, 0, 0, 8)
			};
			StackPanel kpiStack = new StackPanel();
			kpiStack.Children.Add(new TextBlock
			{
				Text = "COLCHON TRAILING DRAWDOWN",
				Foreground = Brushes.Black,
				FontSize = 10,
				FontWeight = FontWeights.Bold
			});
			bufferValueText = new TextBlock
			{
				Text = "$0.00 (100%)",
				Foreground = new SolidColorBrush(Color.FromRgb(21, 128, 61)),
				FontSize = 18,
				FontWeight = FontWeights.Bold,
				Margin = new Thickness(0, 2, 0, 4)
			};
			kpiStack.Children.Add(bufferValueText);

			Border barTrack = new Border
			{
				Height = 7,
				Background = new SolidColorBrush(Color.FromRgb(228, 228, 231)),
				CornerRadius = new CornerRadius(4),
				Margin = new Thickness(0, 0, 0, 5)
			};
			bufferBarFill = new Border
			{
				Height = 7,
				HorizontalAlignment = HorizontalAlignment.Left,
				Width = 290,
				Background = new SolidColorBrush(Color.FromRgb(21, 128, 61)),
				CornerRadius = new CornerRadius(4)
			};
			barTrack.Child = bufferBarFill;
			kpiStack.Children.Add(barTrack);

			hwmMetaText = new TextBlock
			{
				Text = "Equity: $0 · HWM: $0 · Piso: $0",
				Foreground = Brushes.Black,
				FontSize = 11,
				TextWrapping = TextWrapping.Wrap
			};
			kpiStack.Children.Add(hwmMetaText);
			kpiCard.Child = kpiStack;
			body.Children.Add(kpiCard);

			// Resumen en vivo de los 4 escudos
			Border shieldGridCard = new Border
			{
				Background = Brushes.White,
				BorderBrush = new SolidColorBrush(Color.FromRgb(212, 212, 216)),
				BorderThickness = new Thickness(1),
				CornerRadius = new CornerRadius(8),
				Padding = new Thickness(9, 7, 9, 7),
				Margin = new Thickness(0, 0, 0, 8)
			};
			StackPanel metaStack = new StackPanel();
			streakMetaText = new TextBlock { Text = "Trades hoy: 0/6 · Racha perdidas: 0/3", Foreground = Brushes.Black, FontSize = 11.5, FontWeight = FontWeights.SemiBold, Margin = new Thickness(0, 0, 0, 3) };
			cooldownMetaText = new TextBlock { Text = "Enfriamiento (Cooldown): Libre", Foreground = Brushes.Black, FontSize = 11.5, Margin = new Thickness(0, 0, 0, 3) };
			consistencyMetaText = new TextBlock { Text = "Consistencia del dia: 0.0% / 35%", Foreground = Brushes.Black, FontSize = 11.5, Margin = new Thickness(0, 0, 0, 3) };
			sessionNewsMetaText = new TextBlock { Text = "Sesion: 09:30-16:00 · Noticias: Sin alertas", Foreground = Brushes.Black, FontSize = 11.5, TextWrapping = TextWrapping.Wrap };
			metaStack.Children.Add(streakMetaText);
			metaStack.Children.Add(cooldownMetaText);
			metaStack.Children.Add(consistencyMetaText);
			metaStack.Children.Add(sessionNewsMetaText);
			shieldGridCard.Child = metaStack;
			body.Children.Add(shieldGridCard);

			// Botones principales de control rapido
			Grid topBtns = new Grid { Margin = new Thickness(0, 0, 0, 8) };
			topBtns.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
			topBtns.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(6) });
			topBtns.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });

			shieldMasterBtn = ActionButton("Escudo: ACTIVO", Color.FromRgb(9, 9, 11));
			shieldMasterBtn.Click += delegate
			{
				shieldEnabled = !shieldEnabled;
				shieldMasterBtn.Content = shieldEnabled ? "Escudo: ACTIVO" : "Escudo: PAUSA";
				shieldMasterBtn.Background = new SolidColorBrush(shieldEnabled ? Color.FromRgb(9, 9, 11) : Color.FromRgb(113, 113, 122));
				LogEvent("SHIELD_TOGGLE", shieldEnabled ? "Escudo reactivado" : "Escudo pausado manualmente");
				SaveSettings();
				RefreshUi();
			};
			Grid.SetColumn(shieldMasterBtn, 0);
			topBtns.Children.Add(shieldMasterBtn);

			Button exportBtn = ActionButton("Exportar CSV", Color.FromRgb(21, 128, 61));
			exportBtn.Click += delegate
			{
				string path = ExportAuditCsv();
				SetStatus(string.IsNullOrEmpty(path) ? "No se pudo exportar CSV." : "CSV guardado: " + Path.GetFileName(path));
			};
			Grid.SetColumn(exportBtn, 2);
			topBtns.Children.Add(exportBtn);
			body.Children.Add(topBtns);

			// Seccion colapsable 1: Trailing Drawdown y Consistencia (con - / + y listas desplegables)
			StackPanel ddPanel = new StackPanel();
			ddModeBtn = ToggleButton(eodMode ? "Modo DD: Fin de Dia (EOD)" : "Modo DD: Intradia en Vivo");
			ddModeBtn.Click += delegate
			{
				eodMode = !eodMode;
				ddModeBtn.Content = eodMode ? "Modo DD: Fin de Dia (EOD)" : "Modo DD: Intradia en Vivo";
				SaveSettings();
				EvaluateAllShields(true);
			};
			ddPanel.Children.Add(ddModeBtn);

			ddMaxBox = NumBox(ReadStringIni("ddMax", TrailingDrawdownMax.ToString("0.##", CultureInfo.InvariantCulture)), true, false);
			ddSafetyPctBox = NumBox(ReadStringIni("ddSafetyPct", ColchonAlertaPct.ToString("0.##", CultureInfo.InvariantCulture)), true, false);
			consistencyMaxBox = NumBox(ReadStringIni("consistencyMax", ReglaConsistenciaPct.ToString("0.##", CultureInfo.InvariantCulture)), true, false);
			ddPanel.Children.Add(FieldWithControls("Trailing Drawdown Max ($)", ddMaxBox, 100, 100, 100000, "1000", "1500", "2000", "2500", "3000", "5000"));
			ddPanel.Children.Add(FieldWithControls("Alerta Colchon Minimo (%)", ddSafetyPctBox, 5, 5, 80, "10", "15", "20", "25", "30"));
			ddPanel.Children.Add(FieldWithControls("Regla Consistencia Max (%)", consistencyMaxBox, 5, 10, 100, "20", "25", "30", "35", "40", "50"));

			Button resetHwmBtn = SmallButton("Reiniciar HWM / Ciclo (Solo cuenta nueva)");
			resetHwmBtn.Click += delegate
			{
				if (isLocked)
				{
					SetStatus("No puedes reiniciar HWM mientras el candado esta activo.");
					return;
				}
				Account acc = ResolveAccount();
				highWaterMark = acc != null ? ReadAccountEquity(acc) : 0;
				totalProfitCycle = Math.Max(0, todayRealizedPnL);
				LogEvent("HWM_RESET", "HWM reiniciado a $" + highWaterMark.ToString("0.00", CultureInfo.InvariantCulture));
				SaveSettings();
				EvaluateAllShields(true);
			};
			ddPanel.Children.Add(resetHwmBtn);
			body.Children.Add(BuildSection("Escudo 1 y 3: Trailing DD y Consistencia", ddPanel, true));

			// Seccion colapsable 2: Psicologia Operativa (Anti-Overtrading / Anti-Revenge)
			StackPanel psychPanel = new StackPanel();
			maxTradesBox = NumBox(ReadStringIni("maxTrades", MaxTradesDia.ToString(CultureInfo.InvariantCulture)), false, false);
			maxLossesBox = NumBox(ReadStringIni("maxLosses", MaxPerdidasSeguidas.ToString(CultureInfo.InvariantCulture)), false, false);
			cooldownMinBox = NumBox(ReadStringIni("cooldownMin", MinutosCooldown.ToString(CultureInfo.InvariantCulture)), false, false);
			psychPanel.Children.Add(FieldWithControls("Max Trades por Dia", maxTradesBox, 1, 1, 100, "2", "3", "4", "5", "6", "10"));
			psychPanel.Children.Add(FieldWithControls("Max Perdidas Seguidas (Revenge)", maxLossesBox, 1, 1, 20, "2", "3", "4", "5"));
			psychPanel.Children.Add(FieldWithControls("Enfriamiento / Cooldown (min)", cooldownMinBox, 5, 1, 240, "5", "10", "15", "30", "45", "60"));

			flattenOnBreachBtn = ToggleButton(flattenOnBreach ? "Al bloquear: Cerrar y cancelar todo" : "Al bloquear: Solo cancelar pendientes");
			flattenOnBreachBtn.Click += delegate
			{
				flattenOnBreach = !flattenOnBreach;
				flattenOnBreachBtn.Content = flattenOnBreach ? "Al bloquear: Cerrar y cancelar todo" : "Al bloquear: Solo cancelar pendientes";
				SaveSettings();
			};
			psychPanel.Children.Add(flattenOnBreachBtn);
			body.Children.Add(BuildSection("Escudo 2: Psicologia y Cooldown", psychPanel, false));

			// Seccion colapsable 3: Ventana Horaria y Filtro de Noticias (CPI/FOMC/NFP)
			StackPanel timePanel = new StackPanel();
			sessionStartBox = NumBox(ReadStringIni("sessionStart", HoraInicioSesion), false, true);
			sessionEndBox = NumBox(ReadStringIni("sessionEnd", HoraFinSesion), false, true);
			newsWindowBox = NumBox(ReadStringIni("newsWindow", MinutosAntesDespuesNoticia.ToString(CultureInfo.InvariantCulture)), false, false);
			timePanel.Children.Add(FieldWithControls("Inicio Ventana Horaria (HH:mm)", sessionStartBox, 0, 0, 0, "08:30", "09:30", "10:00", "00:00"));
			timePanel.Children.Add(FieldWithControls("Fin Ventana Horaria (HH:mm)", sessionEndBox, 0, 0, 0, "12:00", "15:30", "16:00", "23:59"));
			newsFilterBtn = ToggleButton(newsFilterEnabled ? "Filtro Noticias (CPI/FOMC/NFP): SI" : "Filtro Noticias (CPI/FOMC/NFP): NO");
			newsFilterBtn.Click += delegate
			{
				newsFilterEnabled = !newsFilterEnabled;
				newsFilterBtn.Content = newsFilterEnabled ? "Filtro Noticias (CPI/FOMC/NFP): SI" : "Filtro Noticias (CPI/FOMC/NFP): NO";
				SaveSettings();
				EvaluateAllShields(true);
			};
			timePanel.Children.Add(newsFilterBtn);
			timePanel.Children.Add(FieldWithControls("Bloqueo Noticias +/- (min)", newsWindowBox, 1, 1, 60, "2", "5", "10", "15", "30"));
			body.Children.Add(BuildSection("Escudo 4: Horario y Noticias", timePanel, false));

			// Seccion colapsable 4: Cuenta vigilada y Candado
			StackPanel accPanel = new StackPanel();
			accountListPanel = new StackPanel();
			RebuildAccountRadioList();
			accPanel.Children.Add(accountListPanel);
			Button clearLockBtn = SmallButton("Desbloquear manualmente (Emergencia Sim)");
			clearLockBtn.Click += delegate
			{
				Account acc = ResolveAccount();
				bool isSim = acc != null && acc.Name.IndexOf("Sim", StringComparison.OrdinalIgnoreCase) >= 0;
				if (!isSim && DateTime.Now < lockUntil)
				{
					SetStatus("En cuenta real/fondeo el candado persiste hasta " + lockUntil.ToString("HH:mm", CultureInfo.InvariantCulture) + ".");
					return;
				}
				isLocked = false;
				lockReason = "";
				lockUntil = DateTime.MinValue;
				cooldownUntil = DateTime.MinValue;
				LogEvent("MANUAL_UNLOCK", "Candado liberado en cuenta " + (acc != null ? acc.Name : "N/A"));
				SaveSettings();
				RefreshUi();
			};
			accPanel.Children.Add(clearLockBtn);
			body.Children.Add(BuildSection("Cuenta Vigilada y Candado", accPanel, false));

			// Seccion colapsable 5: Guia integrada (que poner y que esperar)
			body.Children.Add(BuildSection("Guia: que poner y que esperar", BuildFieldGuide(), false));

			// Pie de estado y licencia
			statusLineText = new TextBlock
			{
				Text = statusMessage,
				Foreground = Brushes.Black,
				FontSize = 11,
				TextWrapping = TextWrapping.Wrap,
				Margin = new Thickness(0, 6, 0, 2)
			};
			licenseLineText = new TextBlock
			{
				Text = licenseStatusMsg,
				Foreground = new SolidColorBrush(Color.FromRgb(82, 82, 91)),
				FontSize = 10.5,
				TextWrapping = TextWrapping.Wrap
			};
			body.Children.Add(statusLineText);
			body.Children.Add(licenseLineText);

			UserControlCollection.Add(panel);

			uiTimer = new DispatcherTimer { Interval = TimeSpan.FromMilliseconds(500) };
			uiTimer.Tick += delegate
			{
				EvaluateAllShields(false);
				RefreshUi();
			};
			uiTimer.Start();
			EvaluateAllShields(true);
			RefreshUi();
		}

		private void DestroyPanel()
		{
			if (uiTimer != null) { uiTimer.Stop(); uiTimer = null; }
			activeDropdown = null;
			activeDropButton = null;
			if (panel != null)
			{
				UserControlCollection.Remove(panel);
				panel = null;
			}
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
				panel.Margin = new Thickness(Math.Max(0, origin.Left + now.X - start.X), Math.Max(0, origin.Top + now.Y - start.Y), 0, 0);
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

		#region Barra 3 - Escudo 1 Trailing Drawdown
		private double ReadAccountEquity(Account account)
		{
			if (account == null) return 0;
			double cash = 0;
			double unreal = 0;
			try { cash = account.Get(AccountItem.CashValue, Currency.UsDollar); } catch (Exception) { cash = 0; }
			try { unreal = account.Get(AccountItem.UnrealizedProfitLoss, Currency.UsDollar); } catch (Exception) { unreal = 0; }
			todayUnrealizedPnL = unreal;
			return eodMode ? cash : (cash + unreal);
		}

		private double ReadTodayRealizedPnl(Account account)
		{
			if (account == null) return 0;
			try { return account.Get(AccountItem.RealizedProfitLoss, Currency.UsDollar); }
			catch (Exception) { return 0; }
		}

		private bool EvaluateTrailingDrawdown(Account account, out string breachReason)
		{
			breachReason = "";
			double ddMax = Math.Max(50, ParseDouble(ddMaxBox, TrailingDrawdownMax));
			currentEquity = ReadAccountEquity(account);
			if (currentEquity > 0 && (highWaterMark <= 0 || currentEquity > highWaterMark))
			{
				highWaterMark = currentEquity;
				if ((DateTime.UtcNow - lastIniSaveUtc).TotalSeconds >= 5)
				{
					SaveSettings();
					lastIniSaveUtc = DateTime.UtcNow;
				}
			}
			if (highWaterMark <= 0) highWaterMark = currentEquity;
			drawdownFloor = Math.Max(0, highWaterMark - ddMax);
			drawdownBuffer = Math.Max(0, currentEquity - drawdownFloor);
			drawdownBufferPct = ddMax > 0 ? Math.Max(0, Math.Min(100, (drawdownBuffer / ddMax) * 100.0)) : 0;

			if (highWaterMark > 0 && currentEquity <= drawdownFloor)
			{
				breachReason = "ESCUDO 1 (TRAILING DD): Equity $" + currentEquity.ToString("0.00", CultureInfo.InvariantCulture)
					+ " alcanzo el piso $" + drawdownFloor.ToString("0.00", CultureInfo.InvariantCulture) + " (HWM $" + highWaterMark.ToString("0.00", CultureInfo.InvariantCulture) + ").";
				return true;
			}
			return false;
		}
		#endregion

		#region Barra 4 - Escudo 2 Psicologia Anti-Revenge
		private bool EvaluatePsychologyShield(out string breachReason)
		{
			breachReason = "";
			int maxTrades = Math.Max(1, ParseInt(maxTradesBox, MaxTradesDia));
			int maxLossStreak = Math.Max(1, ParseInt(maxLossesBox, MaxPerdidasSeguidas));

			if (cooldownUntil > DateTime.Now)
			{
				TimeSpan rem = cooldownUntil - DateTime.Now;
				breachReason = "ESCUDO 2 (COOLDOWN ANTI-REVENGE): Espera " + ((int)rem.TotalMinutes).ToString("00", CultureInfo.InvariantCulture)
					+ ":" + rem.Seconds.ToString("00", CultureInfo.InvariantCulture) + " antes de volver a operar.";
				return true;
			}
			if (consecutiveLosses >= maxLossStreak)
			{
				int mins = Math.Max(1, ParseInt(cooldownMinBox, MinutosCooldown));
				cooldownUntil = DateTime.Now.AddMinutes(mins);
				breachReason = "ESCUDO 2 (RACHA DE PERDIDAS): " + consecutiveLosses + " perdidas seguidas. Enfriamiento de " + mins + " min activado.";
				LogEvent("REVENGE_COOLDOWN", breachReason);
				SaveSettings();
				return true;
			}
			if (tradesToday >= maxTrades)
			{
				breachReason = "ESCUDO 2 (ANTI-OVERTRADING): Limite de " + tradesToday + "/" + maxTrades + " trades diarios alcanzado.";
				return true;
			}
			return false;
		}
		#endregion

		#region Barra 5 - Escudo 3 Regla de Consistencia
		private bool EvaluateConsistencyShield(Account account, out string breachReason)
		{
			breachReason = "";
			todayRealizedPnL = ReadTodayRealizedPnl(account);
			double effectiveCycle = Math.Max(totalProfitCycle, Math.Max(0, todayRealizedPnL));
			double maxPct = Math.Max(10, Math.Min(100, ParseDouble(consistencyMaxBox, ReglaConsistenciaPct)));

			if (effectiveCycle <= 0 || todayRealizedPnL <= 0)
			{
				consistencyPct = 0;
				return false;
			}
			consistencyPct = (todayRealizedPnL / effectiveCycle) * 100.0;
			// Solo bloquea si ya existe historial de ciclo previo (para no bloquear el primer trade verde del ciclo)
			if (totalProfitCycle > todayRealizedPnL && consistencyPct >= maxPct)
			{
				breachReason = "ESCUDO 3 (CONSISTENCIA): Ganancia de hoy ($" + todayRealizedPnL.ToString("0.00", CultureInfo.InvariantCulture)
					+ ") alcanzo " + consistencyPct.ToString("0.0", CultureInfo.InvariantCulture) + "% del ciclo (tope " + maxPct.ToString("0", CultureInfo.InvariantCulture) + "%).";
				return true;
			}
			return false;
		}
		#endregion

		#region Barra 6 - Escudo 4 Sesion y Noticias
		private void LoadNewsCalendar()
		{
			newsEvents.Clear();
			try
			{
				if (!File.Exists(newsFile))
				{
					string sample = "# Formato CSV: YYYY-MM-DD HH:mm,EVENTO,IMPACTO\r\n"
						+ "# Agrega aqui fechas de CPI, FOMC o NFP (hora local del equipo)\r\n"
						+ "2026-12-16 14:00,FOMC Rate Decision,HIGH\r\n"
						+ "2027-01-08 08:30,US Non-Farm Payrolls (NFP),HIGH\r\n"
						+ "2027-01-13 08:30,US CPI Inflation,HIGH\r\n";
					File.WriteAllText(newsFile, sample, Encoding.UTF8);
				}
				foreach (string rawLine in File.ReadAllLines(newsFile))
				{
					string line = rawLine.Trim();
					if (string.IsNullOrEmpty(line) || line.StartsWith("#")) continue;
					string[] cols = line.Split(',');
					if (cols.Length < 2) continue;
					DateTime dt;
					if (DateTime.TryParseExact(cols[0].Trim(), "yyyy-MM-dd HH:mm", CultureInfo.InvariantCulture, DateTimeStyles.None, out dt))
					{
						newsEvents.Add(new PgsNewsItem
						{
							Time = dt,
							Title = cols[1].Trim(),
							Impact = cols.Length >= 3 ? cols[2].Trim() : "HIGH"
						});
					}
				}
			}
			catch (Exception ex)
			{
				LogEvent("NEWS_LOAD_ERR", ex.Message);
			}
		}

		private bool EvaluateSessionAndNewsShield(out string breachReason)
		{
			breachReason = "";
			activeNewsAlert = "";
			DateTime now = DateTime.Now;

			TimeSpan startTs = ParseTimeSpan(sessionStartBox != null ? sessionStartBox.Text : HoraInicioSesion, new TimeSpan(9, 30, 0));
			TimeSpan endTs = ParseTimeSpan(sessionEndBox != null ? sessionEndBox.Text : HoraFinSesion, new TimeSpan(16, 0, 0));
			TimeSpan currentTod = now.TimeOfDay;
			bool inside = startTs <= endTs
				? (currentTod >= startTs && currentTod <= endTs)
				: (currentTod >= startTs || currentTod <= endTs);

			if (!inside)
			{
				breachReason = "ESCUDO 4 (HORARIO): Fuera de ventana permitida (" + startTs.ToString(@"hh\:mm") + " - " + endTs.ToString(@"hh\:mm") + ").";
				return true;
			}

			if (newsFilterEnabled)
			{
				int padMin = Math.Max(1, ParseInt(newsWindowBox, MinutosAntesDespuesNoticia));
				foreach (PgsNewsItem item in newsEvents)
				{
					double diffMin = Math.Abs((item.Time - now).TotalMinutes);
					if (diffMin <= padMin)
					{
						activeNewsAlert = item.Title + " (" + item.Time.ToString("HH:mm", CultureInfo.InvariantCulture) + ")";
						breachReason = "FILTRO DE NOTICIAS (" + item.Impact + "): " + item.Title + " dentro de +/-" + padMin + " min.";
						return true;
					}
				}
			}
			return false;
		}
		#endregion

		#region Barra 7 - Vigilancia Continua y Candado
		private void SubscribeAccountEvents()
		{
			if (subscribed) return;
			foreach (Account acc in Account.All)
			{
				acc.ExecutionUpdate += OnAccountExecutionUpdate;
				acc.OrderUpdate += OnAccountOrderUpdate;
				acc.PositionUpdate += OnAccountPositionUpdate;
			}
			subscribed = true;
		}

		private void UnsubscribeAccountEvents()
		{
			if (!subscribed) return;
			foreach (Account acc in Account.All)
			{
				acc.ExecutionUpdate -= OnAccountExecutionUpdate;
				acc.OrderUpdate -= OnAccountOrderUpdate;
				acc.PositionUpdate -= OnAccountPositionUpdate;
			}
			subscribed = false;
		}

		private void OnAccountExecutionUpdate(object sender, ExecutionEventArgs e)
		{
			if (!isManager || e == null || e.Execution == null) return;
			Account acc = ResolveAccount();
			if (acc == null || e.Execution.Account != acc) return;

			if (ChartControl != null)
			{
				ChartControl.Dispatcher.InvokeAsync(new Action(delegate
				{
					EvaluateAllShields(true);
					RefreshUi();
				}));
			}
		}

		private void OnAccountOrderUpdate(object sender, OrderEventArgs e)
		{
			if (!isManager || !shieldEnabled || e == null || e.Order == null) return;
			Account acc = ResolveAccount();
			if (acc == null || e.Order.Account != acc) return;
			if (!IsOrderWorking(e.Order)) return;
			if (e.Order.Name == "PGS-FLATTEN") return;

			if (isLocked || cooldownUntil > DateTime.Now)
			{
				blockedAttemptsToday++;
				string why = isLocked ? lockReason : "Orden bloqueada durante Cooldown anti-revenge";
				RecordAudit("ORDER_BLOCKED", acc.Name, e.Order.Instrument != null ? e.Order.Instrument.FullName : "", why, currentEquity, drawdownBuffer);
				try { acc.Cancel(new[] { e.Order }); } catch (Exception) { }
				SetStatus("Intento bloqueado (#" + blockedAttemptsToday + "): " + why);
			}
		}

		private void OnAccountPositionUpdate(object sender, PositionEventArgs e)
		{
			if (!isManager || e == null || e.Position == null) return;
			Account acc = ResolveAccount();
			if (acc == null || e.Position.Account != acc) return;

			string key = acc.Name + "|" + (e.Position.Instrument != null ? e.Position.Instrument.FullName : "");
			int prevQty = 0;
			lastPosQty.TryGetValue(key, out prevQty);
			int nowQty = e.Position.MarketPosition == MarketPosition.Flat ? 0 : e.Position.Quantity;
			lastPosQty[key] = nowQty;

			// Trade cerrado: actualiza contador diario, racha de perdidas y ciclo de consistencia
			if (prevQty > 0 && nowQty == 0)
			{
				double nowRealized = ReadTodayRealizedPnl(acc);
				double prevRealized = 0;
				lastRealizedByAccount.TryGetValue(acc.Name, out prevRealized);
				double tradeDelta = nowRealized - prevRealized;
				lastRealizedByAccount[acc.Name] = nowRealized;

				tradesToday++;
				if (tradeDelta < 0)
				{
					consecutiveLosses++;
					RecordAudit("TRADE_LOSS", acc.Name, key, "Perdida $" + tradeDelta.ToString("0.00", CultureInfo.InvariantCulture) + " (racha " + consecutiveLosses + ")", currentEquity, drawdownBuffer);
				}
				else if (tradeDelta > 0)
				{
					consecutiveLosses = 0;
					totalProfitCycle += tradeDelta;
					RecordAudit("TRADE_WIN", acc.Name, key, "Ganancia +$" + tradeDelta.ToString("0.00", CultureInfo.InvariantCulture), currentEquity, drawdownBuffer);
				}
				SaveSettings();
			}

			if (ChartControl != null)
			{
				ChartControl.Dispatcher.InvokeAsync(new Action(delegate
				{
					EvaluateAllShields(true);
					RefreshUi();
				}));
			}
		}

		private void EvaluateAllShields(bool forceEnforce)
		{
			if (!isManager) return;
			CheckNewTradingDay();
			Account acc = ResolveAccount();
			if (acc == null) return;

			if (!isLicensed)
			{
				isLocked = true;
				lockReason = licenseStatusMsg;
				return;
			}

			string ddReason;
			bool ddHit = EvaluateTrailingDrawdown(acc, out ddReason);

			string psychReason;
			bool psychHit = EvaluatePsychologyShield(out psychReason);

			string consReason;
			bool consHit = EvaluateConsistencyShield(acc, out consReason);

			string timeReason;
			bool timeHit = EvaluateSessionAndNewsShield(out timeReason);

			if (!shieldEnabled) return;

			// Verifica si un candado diario persistente ya vencio
			if (isLocked && lockUntil != DateTime.MinValue && DateTime.Now >= lockUntil && !ddHit && !psychHit && !consHit && !timeHit)
			{
				isLocked = false;
				lockReason = "";
				lockUntil = DateTime.MinValue;
				SaveSettings();
			}

			string activeBreach = ddHit ? ddReason : (psychHit ? psychReason : (consHit ? consReason : (timeHit ? timeReason : "")));
			if (!string.IsNullOrEmpty(activeBreach))
			{
				if (!isLocked || lockReason != activeBreach)
				{
					isLocked = true;
					lockReason = activeBreach;
					if (ddHit || consHit || (psychHit && cooldownUntil <= DateTime.Now))
						lockUntil = DateTime.Today.AddDays(1);
					else if (cooldownUntil > DateTime.Now)
						lockUntil = cooldownUntil;
					RecordAudit("SHIELD_LOCK", acc.Name, Instrument != null ? Instrument.FullName : "", activeBreach, currentEquity, drawdownBuffer);
					SaveSettings();
				}
				if (forceEnforce || (DateTime.UtcNow - lastEnforcementUtc).TotalSeconds >= 2)
				{
					EnforceAccountLock(acc);
					lastEnforcementUtc = DateTime.UtcNow;
				}
			}
		}

		private void EnforceAccountLock(Account acc)
		{
			if (acc == null || State != State.Realtime) return;
			List<Order> working = new List<Order>();
			foreach (Order o in acc.Orders)
			{
				if (IsOrderWorking(o) && o.Name != "PGS-FLATTEN") working.Add(o);
			}
			if (working.Count > 0)
			{
				try { acc.Cancel(working.ToArray()); } catch (Exception) { }
			}
			if (!flattenOnBreach) return;

			foreach (Position pos in acc.Positions)
			{
				if (pos.MarketPosition == MarketPosition.Flat || pos.Quantity <= 0 || pos.Instrument == null) continue;
				OrderAction exitAction = pos.MarketPosition == MarketPosition.Long ? OrderAction.Sell : OrderAction.Buy;
				try
				{
					Order flat = acc.CreateOrder(pos.Instrument, exitAction, OrderType.Market, OrderEntry.Manual, TimeInForce.Day, pos.Quantity, 0, 0, "", "PGS-FLATTEN", DateTime.MaxValue, null);
					acc.Submit(new[] { flat });
					RecordAudit("AUTO_FLATTEN", acc.Name, pos.Instrument.FullName, "Cierre automatico por candado: " + lockReason, currentEquity, drawdownBuffer);
				}
				catch (Exception ex)
				{
					LogEvent("FLATTEN_ERR", ex.Message);
				}
			}
		}

		private void CheckNewTradingDay()
		{
			string today = DateTime.Today.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);
			if (lastSessionDate == today) return;
			if (!string.IsNullOrEmpty(lastSessionDate))
			{
				tradesToday = 0;
				consecutiveLosses = 0;
				blockedAttemptsToday = 0;
				cooldownUntil = DateTime.MinValue;
				if (lockUntil != DateTime.MinValue && DateTime.Now >= lockUntil)
				{
					isLocked = false;
					lockReason = "";
					lockUntil = DateTime.MinValue;
				}
				LogEvent("NEW_DAY", "Contadores diarios reiniciados para " + today + ". HWM conservado en $" + highWaterMark.ToString("0.00", CultureInfo.InvariantCulture));
			}
			lastSessionDate = today;
		}

		private static bool IsOrderWorking(Order order)
		{
			return order.OrderState == OrderState.Working
				|| order.OrderState == OrderState.Accepted
				|| order.OrderState == OrderState.Submitted
				|| order.OrderState == OrderState.TriggerPending
				|| order.OrderState == OrderState.PartFilled;
		}
		#endregion

		#region Barra 8 - Persistencia INI y Diario CSV
		private void SaveSettings()
		{
			if (string.IsNullOrEmpty(settingsFile)) return;
			try
			{
				StringBuilder sb = new StringBuilder();
				sb.AppendLine("sessionDate=" + lastSessionDate);
				sb.AppendLine("account=" + (activeAccount != null ? activeAccount.Name : (CuentaObjetivo ?? "")));
				sb.AppendLine("highWaterMark=" + highWaterMark.ToString("0.####", CultureInfo.InvariantCulture));
				sb.AppendLine("totalProfitCycle=" + totalProfitCycle.ToString("0.####", CultureInfo.InvariantCulture));
				sb.AppendLine("tradesToday=" + tradesToday.ToString(CultureInfo.InvariantCulture));
				sb.AppendLine("consecutiveLosses=" + consecutiveLosses.ToString(CultureInfo.InvariantCulture));
				sb.AppendLine("blockedAttemptsToday=" + blockedAttemptsToday.ToString(CultureInfo.InvariantCulture));
				sb.AppendLine("isLocked=" + (isLocked ? "1" : "0"));
				sb.AppendLine("lockReason=" + (lockReason ?? "").Replace("\r", " ").Replace("\n", " "));
				sb.AppendLine("lockUntil=" + (lockUntil == DateTime.MinValue ? "" : lockUntil.ToString("o", CultureInfo.InvariantCulture)));
				sb.AppendLine("cooldownUntil=" + (cooldownUntil == DateTime.MinValue ? "" : cooldownUntil.ToString("o", CultureInfo.InvariantCulture)));
				sb.AppendLine("shieldEnabled=" + (shieldEnabled ? "1" : "0"));
				sb.AppendLine("eodMode=" + (eodMode ? "1" : "0"));
				sb.AppendLine("newsFilterEnabled=" + (newsFilterEnabled ? "1" : "0"));
				sb.AppendLine("flattenOnBreach=" + (flattenOnBreach ? "1" : "0"));
				if (ddMaxBox != null) sb.AppendLine("ddMax=" + ddMaxBox.Text);
				if (ddSafetyPctBox != null) sb.AppendLine("ddSafetyPct=" + ddSafetyPctBox.Text);
				if (maxTradesBox != null) sb.AppendLine("maxTrades=" + maxTradesBox.Text);
				if (maxLossesBox != null) sb.AppendLine("maxLosses=" + maxLossesBox.Text);
				if (cooldownMinBox != null) sb.AppendLine("cooldownMin=" + cooldownMinBox.Text);
				if (consistencyMaxBox != null) sb.AppendLine("consistencyMax=" + consistencyMaxBox.Text);
				if (sessionStartBox != null) sb.AppendLine("sessionStart=" + sessionStartBox.Text);
				if (sessionEndBox != null) sb.AppendLine("sessionEnd=" + sessionEndBox.Text);
				if (newsWindowBox != null) sb.AppendLine("newsWindow=" + newsWindowBox.Text);
				if (panel != null)
				{
					sb.AppendLine("panelLeft=" + panel.Margin.Left.ToString("0.#", CultureInfo.InvariantCulture));
					sb.AppendLine("panelTop=" + panel.Margin.Top.ToString("0.#", CultureInfo.InvariantCulture));
				}
				File.WriteAllText(settingsFile, sb.ToString(), Encoding.UTF8);
			}
			catch (Exception ex)
			{
				LogEvent("INI_SAVE_ERR", ex.Message);
			}
		}

		private void LoadSettings()
		{
			loadedIni.Clear();
			totalProfitCycle = Math.Max(0, GananciaCicloInicial);
			if (string.IsNullOrEmpty(settingsFile) || !File.Exists(settingsFile)) return;
			try
			{
				foreach (string line in File.ReadAllLines(settingsFile))
				{
					int eq = line.IndexOf('=');
					if (eq <= 0) continue;
					loadedIni[line.Substring(0, eq).Trim()] = line.Substring(eq + 1).Trim();
				}
				lastSessionDate = ReadStringIni("sessionDate", "");
				highWaterMark = ReadDoubleIni("highWaterMark", 0);
				totalProfitCycle = Math.Max(totalProfitCycle, ReadDoubleIni("totalProfitCycle", 0));
				tradesToday = (int)ReadDoubleIni("tradesToday", 0);
				consecutiveLosses = (int)ReadDoubleIni("consecutiveLosses", 0);
				blockedAttemptsToday = (int)ReadDoubleIni("blockedAttemptsToday", 0);
				isLocked = ReadStringIni("isLocked", "0") == "1";
				lockReason = ReadStringIni("lockReason", "");
				shieldEnabled = ReadStringIni("shieldEnabled", "1") == "1";
				eodMode = ReadStringIni("eodMode", ModoDrawdown == PgsDrawdownMode.FinDeDiaEOD ? "1" : "0") == "1";
				newsFilterEnabled = ReadStringIni("newsFilterEnabled", FiltroNoticiasActivo ? "1" : "0") == "1";
				flattenOnBreach = ReadStringIni("flattenOnBreach", CerrarPosicionesAlBloquear ? "1" : "0") == "1";

				DateTime parsed;
				if (DateTime.TryParse(ReadStringIni("lockUntil", ""), CultureInfo.InvariantCulture, DateTimeStyles.RoundtripKind, out parsed))
					lockUntil = parsed;
				if (DateTime.TryParse(ReadStringIni("cooldownUntil", ""), CultureInfo.InvariantCulture, DateTimeStyles.RoundtripKind, out parsed))
					cooldownUntil = parsed;

				string savedAcc = ReadStringIni("account", CuentaObjetivo ?? "");
				if (!string.IsNullOrEmpty(savedAcc)) activeAccount = FindAccountByName(savedAcc);
			}
			catch (Exception ex)
			{
				LogEvent("INI_LOAD_ERR", ex.Message);
			}
		}

		private void RecordAudit(string type, string accountName, string instrumentName, string detail, double equity, double buffer)
		{
			auditEvents.Add(new PgsAuditEvent
			{
				Timestamp = DateTime.Now,
				EventType = type,
				AccountName = accountName ?? "",
				InstrumentName = instrumentName ?? "",
				Detail = detail ?? "",
				Equity = equity,
				DrawdownBuffer = buffer
			});
			LogEvent(type, accountName + " | " + instrumentName + " | " + detail);
		}

		private void LogEvent(string category, string message)
		{
			if (string.IsNullOrEmpty(logFile)) return;
			try
			{
				string line = DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss", CultureInfo.InvariantCulture)
					+ " [" + category + "] " + message + Environment.NewLine;
				File.AppendAllText(logFile, line, Encoding.UTF8);
			}
			catch (Exception) { }
		}

		private string ExportAuditCsv()
		{
			if (string.IsNullOrEmpty(dataFolder)) return "";
			try
			{
				Account acc = ResolveAccount();
				string accName = CleanFileName(acc != null ? acc.Name : "CUENTA");
				string file = Path.Combine(dataFolder, "auditoria_" + accName + "_" + DateTime.Now.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture) + ".csv");
				StringBuilder sb = new StringBuilder();
				sb.AppendLine("Timestamp,Tipo,Cuenta,Instrumento,Equity,ColchonDD,Detalle");
				foreach (PgsAuditEvent ev in auditEvents)
				{
					sb.Append(ev.Timestamp.ToString("yyyy-MM-dd HH:mm:ss", CultureInfo.InvariantCulture)).Append(',')
					  .Append(CsvEscape(ev.EventType)).Append(',')
					  .Append(CsvEscape(ev.AccountName)).Append(',')
					  .Append(CsvEscape(ev.InstrumentName)).Append(',')
					  .Append(ev.Equity.ToString("0.00", CultureInfo.InvariantCulture)).Append(',')
					  .Append(ev.DrawdownBuffer.ToString("0.00", CultureInfo.InvariantCulture)).Append(',')
					  .AppendLine(CsvEscape(ev.Detail));
				}
				File.WriteAllText(file, sb.ToString(), Encoding.UTF8);
				return file;
			}
			catch (Exception ex)
			{
				LogEvent("CSV_ERR", ex.Message);
				return "";
			}
		}

		private static string CsvEscape(string s)
		{
			if (string.IsNullOrEmpty(s)) return "";
			return "\"" + s.Replace("\"", "\"\"") + "\"";
		}
		#endregion

		#region Barra 9 - Propiedades y Utilidades WPF
		private void RefreshUi()
		{
			if (panel == null) return;
			Account acc = ResolveAccount();
			if (accountHeaderText != null)
				accountHeaderText.Text = (acc != null ? acc.Name : "Sin cuenta") + " · PnL Hoy " + todayRealizedPnL.ToString("+0.00;-0.00;0.00", CultureInfo.InvariantCulture);

			if (redBanner != null && redBannerText != null)
			{
				bool showRed = isLocked || cooldownUntil > DateTime.Now || !isLicensed;
				redBanner.Visibility = showRed ? Visibility.Visible : Visibility.Collapsed;
				if (showRed)
				{
					string msg = !isLicensed ? licenseStatusMsg : lockReason;
					if (cooldownUntil > DateTime.Now)
					{
						TimeSpan rem = cooldownUntil - DateTime.Now;
						msg += " · Cooldown " + ((int)rem.TotalMinutes).ToString("00", CultureInfo.InvariantCulture) + ":" + rem.Seconds.ToString("00", CultureInfo.InvariantCulture);
					}
					redBannerText.Text = msg;
				}
			}

			double safetyPct = Math.Max(5, Math.Min(80, ParseDouble(ddSafetyPctBox, ColchonAlertaPct)));
			Color healthColor = drawdownBufferPct <= safetyPct
				? Color.FromRgb(185, 28, 28)
				: (drawdownBufferPct <= safetyPct * 2 ? Color.FromRgb(180, 83, 9) : Color.FromRgb(21, 128, 61));
			if (bufferValueText != null)
			{
				bufferValueText.Text = "$" + drawdownBuffer.ToString("0.00", CultureInfo.InvariantCulture)
					+ " (" + drawdownBufferPct.ToString("0", CultureInfo.InvariantCulture) + "%)";
				bufferValueText.Foreground = new SolidColorBrush(healthColor);
			}
			if (bufferBarFill != null)
			{
				bufferBarFill.Width = Math.Max(4, 290.0 * (drawdownBufferPct / 100.0));
				bufferBarFill.Background = new SolidColorBrush(healthColor);
			}
			if (hwmMetaText != null)
			{
				hwmMetaText.Text = "Equity $" + currentEquity.ToString("0.00", CultureInfo.InvariantCulture)
					+ " · HWM $" + highWaterMark.ToString("0.00", CultureInfo.InvariantCulture)
					+ " · Piso $" + drawdownFloor.ToString("0.00", CultureInfo.InvariantCulture);
			}
			if (streakMetaText != null)
			{
				int maxT = Math.Max(1, ParseInt(maxTradesBox, MaxTradesDia));
				int maxL = Math.Max(1, ParseInt(maxLossesBox, MaxPerdidasSeguidas));
				streakMetaText.Text = "Trades hoy: " + tradesToday + "/" + maxT + " · Racha perdidas: " + consecutiveLosses + "/" + maxL + " · Bloqueos: " + blockedAttemptsToday;
			}
			if (cooldownMetaText != null)
			{
				if (cooldownUntil > DateTime.Now)
				{
					TimeSpan rem = cooldownUntil - DateTime.Now;
					cooldownMetaText.Text = "Cooldown activo: " + ((int)rem.TotalMinutes).ToString("00", CultureInfo.InvariantCulture) + ":" + rem.Seconds.ToString("00", CultureInfo.InvariantCulture) + " restantes";
					cooldownMetaText.Foreground = new SolidColorBrush(Color.FromRgb(185, 28, 28));
				}
				else
				{
					cooldownMetaText.Text = "Enfriamiento (Cooldown): Libre";
					cooldownMetaText.Foreground = Brushes.Black;
				}
			}
			if (consistencyMetaText != null)
			{
				double maxC = Math.Max(10, Math.Min(100, ParseDouble(consistencyMaxBox, ReglaConsistenciaPct)));
				consistencyMetaText.Text = "Consistencia del dia: " + consistencyPct.ToString("0.0", CultureInfo.InvariantCulture) + "% / " + maxC.ToString("0", CultureInfo.InvariantCulture) + "% (Ciclo $" + totalProfitCycle.ToString("0.00", CultureInfo.InvariantCulture) + ")";
			}
			if (sessionNewsMetaText != null)
			{
				string sStart = sessionStartBox != null ? sessionStartBox.Text : HoraInicioSesion;
				string sEnd = sessionEndBox != null ? sessionEndBox.Text : HoraFinSesion;
				sessionNewsMetaText.Text = "Sesion: " + sStart + "-" + sEnd + " · " + (string.IsNullOrEmpty(activeNewsAlert) ? "Noticias: Sin alertas" : "ALERTA: " + activeNewsAlert);
			}
			if (statusLineText != null) statusLineText.Text = statusMessage;
			if (licenseLineText != null) licenseLineText.Text = licenseStatusMsg;
		}

		private void SetStatus(string msg)
		{
			statusMessage = msg ?? "";
			if (statusLineText != null) statusLineText.Text = statusMessage;
		}

		private Account ResolveAccount()
		{
			if (activeAccount != null) return activeAccount;
			if (!string.IsNullOrWhiteSpace(CuentaObjetivo))
			{
				Account target = FindAccountByName(CuentaObjetivo.Trim());
				if (target != null) { activeAccount = target; return activeAccount; }
			}
			foreach (Account acc in Account.All)
			{
				if (acc.Name.IndexOf("Sim", StringComparison.OrdinalIgnoreCase) >= 0) { activeAccount = acc; return activeAccount; }
			}
			foreach (Account acc in Account.All) { activeAccount = acc; return activeAccount; }
			return null;
		}

		private static Account FindAccountByName(string name)
		{
			if (string.IsNullOrEmpty(name)) return null;
			foreach (Account acc in Account.All)
				if (string.Equals(acc.Name, name, StringComparison.OrdinalIgnoreCase)) return acc;
			return null;
		}

		private void RebuildAccountRadioList()
		{
			if (accountListPanel == null) return;
			accountListPanel.Children.Clear();
			Account current = ResolveAccount();
			foreach (Account acc in Account.All)
			{
				Account captured = acc;
				CheckBox cb = new CheckBox
				{
					Content = captured.Name,
					Foreground = Brushes.Black,
					Background = Brushes.White,
					FontWeight = FontWeights.SemiBold,
					FontSize = 12,
					Cursor = Cursors.Hand,
					Template = BuildCheckBoxTemplate(),
					IsChecked = current != null && captured.Name == current.Name,
					Margin = new Thickness(0, 3, 0, 3)
				};
				cb.Checked += delegate
				{
					activeAccount = captured;
					foreach (object child in accountListPanel.Children)
					{
						CheckBox other = child as CheckBox;
						if (other != null && other != cb) other.IsChecked = false;
					}
					SaveSettings();
					EvaluateAllShields(true);
					RefreshUi();
				};
				accountListPanel.Children.Add(cb);
			}
		}

		private void ClaimGuard()
		{
			lock (GuardLocks)
			{
				string key = Instrument != null ? Instrument.FullName : "GLOBAL";
				PropGuardShield current;
				if (!GuardByInstrument.TryGetValue(key, out current) || current == null)
				{
					GuardByInstrument[key] = this;
					isManager = true;
				}
				else isManager = current == this;
			}
		}

		private void ReleaseGuard()
		{
			lock (GuardLocks)
			{
				string key = Instrument != null ? Instrument.FullName : "GLOBAL";
				PropGuardShield current;
				if (GuardByInstrument.TryGetValue(key, out current) && current == this)
					GuardByInstrument.Remove(key);
			}
		}

		private static Style BuildLightTextStyle()
		{
			Style st = new Style(typeof(TextBlock));
			st.Setters.Add(new Setter(TextBlock.ForegroundProperty, Brushes.Black));
			return st;
		}

		private static void ApplyLightTheme(FrameworkElement root)
		{
			root.Resources[typeof(TextBlock)] = BuildLightTextStyle();
			root.Resources[SystemColors.ControlTextBrushKey] = Brushes.Black;
			root.Resources[SystemColors.WindowTextBrushKey] = Brushes.Black;
			root.Resources[SystemColors.WindowBrushKey] = Brushes.White;
			root.Resources[SystemColors.ControlBrushKey] = new SolidColorBrush(Color.FromRgb(244, 244, 245));
		}

		private static ControlTemplate BuildButtonTemplate()
		{
			ControlTemplate tpl = new ControlTemplate(typeof(Button));
			FrameworkElementFactory border = new FrameworkElementFactory(typeof(Border));
			border.Name = "BtnBorder";
			border.SetValue(Border.BackgroundProperty, new TemplateBindingExtension(Control.BackgroundProperty));
			border.SetValue(Border.BorderBrushProperty, new TemplateBindingExtension(Control.BorderBrushProperty));
			border.SetValue(Border.BorderThicknessProperty, new TemplateBindingExtension(Control.BorderThicknessProperty));
			border.SetValue(Border.CornerRadiusProperty, new CornerRadius(7));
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
			pressed.Setters.Add(new Setter(UIElement.OpacityProperty, 0.75, "BtnBorder"));
			tpl.Triggers.Add(pressed);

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
			border.AppendChild(host);
			tpl.VisualTree = border;

			Trigger focused = new Trigger { Property = UIElement.IsKeyboardFocusedProperty, Value = true };
			focused.Setters.Add(new Setter(Border.BorderBrushProperty, Brushes.Black, "BoxBorder"));
			focused.Setters.Add(new Setter(Border.BorderThicknessProperty, new Thickness(1.5), "BoxBorder"));
			tpl.Triggers.Add(focused);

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
				Height = 36,
				Padding = new Thickness(8, 0, 8, 0),
				Background = new SolidColorBrush(color),
				Foreground = Brushes.White,
				BorderBrush = new SolidColorBrush(color),
				BorderThickness = new Thickness(1),
				FontSize = 12.5,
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
				Height = 32,
				Margin = new Thickness(0, 4, 0, 2),
				Padding = new Thickness(8, 0, 8, 0),
				Background = new SolidColorBrush(Color.FromRgb(244, 244, 245)),
				Foreground = Brushes.Black,
				BorderBrush = new SolidColorBrush(Color.FromRgb(212, 212, 216)),
				BorderThickness = new Thickness(1),
				FontSize = 11.5,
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
				Height = 32,
				Margin = new Thickness(0, 0, 0, 8),
				Padding = new Thickness(8, 0, 8, 0),
				Background = new SolidColorBrush(Color.FromRgb(244, 244, 245)),
				Foreground = Brushes.Black,
				BorderBrush = Brushes.Black,
				BorderThickness = new Thickness(1),
				FontSize = 11.5,
				FontWeight = FontWeights.Bold,
				Cursor = Cursors.Hand,
				Template = BuildButtonTemplate(),
				HorizontalAlignment = HorizontalAlignment.Stretch
			};
		}

		private Border BuildSection(string title, UIElement content, bool expanded)
		{
			Border outer = new Border
			{
				Background = Brushes.White,
				BorderBrush = new SolidColorBrush(Color.FromRgb(212, 212, 216)),
				BorderThickness = new Thickness(1),
				CornerRadius = new CornerRadius(8),
				Margin = new Thickness(0, 0, 0, 7)
			};
			StackPanel stack = new StackPanel();
			outer.Child = stack;

			bool open = expanded;
			TextBlock chevron = new TextBlock
			{
				Text = open ? "▾" : "▸",
				Foreground = Brushes.Black,
				FontSize = 12,
				FontWeight = FontWeights.Bold,
				Margin = new Thickness(0, 0, 6, 0)
			};
			TextBlock label = new TextBlock
			{
				Text = title,
				Foreground = Brushes.Black,
				FontSize = 12,
				FontWeight = FontWeights.Bold
			};
			StackPanel hdrRow = new StackPanel { Orientation = Orientation.Horizontal };
			hdrRow.Children.Add(chevron);
			hdrRow.Children.Add(label);

			Border hdrBtn = new Border
			{
				Background = new SolidColorBrush(Color.FromRgb(244, 244, 245)),
				CornerRadius = new CornerRadius(7),
				Padding = new Thickness(9, 7, 9, 7),
				Cursor = Cursors.Hand,
				Child = hdrRow
			};
			Border contentWrap = new Border
			{
				Padding = new Thickness(9, 8, 9, 8),
				Visibility = open ? Visibility.Visible : Visibility.Collapsed,
				Child = content
			};
			hdrBtn.MouseLeftButtonDown += delegate
			{
				open = !open;
				chevron.Text = open ? "▾" : "▸";
				contentWrap.Visibility = open ? Visibility.Visible : Visibility.Collapsed;
			};

			stack.Children.Add(hdrBtn);
			stack.Children.Add(contentWrap);
			return outer;
		}

		private TextBox NumBox(string value, bool allowDecimal, bool allowColon)
		{
			TextBox box = new TextBox
			{
				Text = value ?? "",
				Height = 30,
				Padding = new Thickness(8, 3, 8, 3),
				Background = Brushes.White,
				Foreground = Brushes.Black,
				CaretBrush = Brushes.Black,
				BorderBrush = new SolidColorBrush(Color.FromRgb(161, 161, 170)),
				BorderThickness = new Thickness(1),
				FontSize = 12.5,
				FontWeight = FontWeights.SemiBold,
				Template = BuildTextBoxTemplate(),
				VerticalContentAlignment = VerticalAlignment.Center
			};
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
			box.KeyDown += delegate(object s, KeyEventArgs e) { if ((Keyboard.Modifiers & ModifierKeys.Control) == 0) e.Handled = true; };
			box.KeyUp += delegate(object s, KeyEventArgs e) { if ((Keyboard.Modifiers & ModifierKeys.Control) == 0) e.Handled = true; };
			box.TextInput += delegate(object s, TextCompositionEventArgs e) { e.Handled = true; };
			box.TextChanged += delegate
			{
				EvaluateAllShields(false);
				RefreshUi();
			};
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
			if (key == Key.Escape) { Keyboard.ClearFocus(); e.Handled = true; return; }
			if (key == Key.Enter || key == Key.Return)
			{
				SaveSettings();
				EvaluateAllShields(false);
				RefreshUi();
				Keyboard.ClearFocus();
				e.Handled = true;
				return;
			}

			string text = tb.Text ?? "";
			int start = Math.Max(0, Math.Min(tb.SelectionStart, text.Length));
			int len = Math.Max(0, Math.Min(tb.SelectionLength, text.Length - start));

			if (key == Key.Left) { tb.Select(len > 0 ? start : Math.Max(0, start - 1), 0); e.Handled = true; return; }
			if (key == Key.Right) { tb.Select(len > 0 ? start + len : Math.Min(text.Length, start + 1), 0); e.Handled = true; return; }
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
			if (!shift && key >= Key.D0 && key <= Key.D9) { InsertChar(tb, (char)('0' + (key - Key.D0))); e.Handled = true; return; }
			if (key >= Key.NumPad0 && key <= Key.NumPad9) { InsertChar(tb, (char)('0' + (key - Key.NumPad0))); e.Handled = true; return; }
			if (allowDecimal && (key == Key.Decimal || (!shift && (key == Key.OemPeriod || key == Key.OemComma))))
			{
				if (text.Remove(start, len).IndexOf('.') < 0) InsertChar(tb, '.');
				e.Handled = true;
				return;
			}
			if (allowColon && (key == Key.Oem1 || (shift && key == Key.OemPeriod)))
			{
				if (text.Remove(start, len).IndexOf(':') < 0) InsertChar(tb, ':');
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

		private UIElement FieldWithControls(string label, TextBox box, double step, double minVal, double maxVal, params string[] presets)
		{
			StackPanel wrapper = new StackPanel { Margin = new Thickness(0, 0, 0, 7) };
			wrapper.Children.Add(new TextBlock { Text = label, Foreground = Brushes.Black, FontSize = 11, FontWeight = FontWeights.SemiBold, Margin = new Thickness(0, 0, 0, 2) });

			Grid row = new Grid();
			if (step > 0)
			{
				row.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
				row.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
				row.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
				row.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });

				Button minus = MiniBtn("-");
				minus.Margin = new Thickness(0, 0, 4, 0);
				minus.Click += delegate
				{
					double cur = ParseDouble(box, minVal);
					box.Text = Math.Max(minVal, cur - step).ToString("0.##", CultureInfo.InvariantCulture);
					SaveSettings();
				};
				Button plus = MiniBtn("+");
				plus.Margin = new Thickness(4, 0, 0, 0);
				plus.Click += delegate
				{
					double cur = ParseDouble(box, minVal);
					box.Text = Math.Min(maxVal, cur + step).ToString("0.##", CultureInfo.InvariantCulture);
					SaveSettings();
				};
				Grid.SetColumn(minus, 0);
				Grid.SetColumn(box, 1);
				Grid.SetColumn(plus, 2);
				row.Children.Add(minus);
				row.Children.Add(box);
				row.Children.Add(plus);
			}
			else
			{
				row.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
				row.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
				Grid.SetColumn(box, 0);
				row.Children.Add(box);
			}

			Button dropBtn = MiniBtn("▾");
			dropBtn.Margin = new Thickness(4, 0, 0, 0);
			Grid.SetColumn(dropBtn, step > 0 ? 3 : 1);
			row.Children.Add(dropBtn);
			wrapper.Children.Add(row);

			WrapPanel optWrap = new WrapPanel();
			Border dropBox = new Border
			{
				Background = Brushes.White,
				BorderBrush = Brushes.Black,
				BorderThickness = new Thickness(1),
				CornerRadius = new CornerRadius(6),
				Padding = new Thickness(4),
				Margin = new Thickness(0, 3, 0, 0),
				Visibility = Visibility.Collapsed,
				Child = optWrap
			};
			foreach (string preset in presets)
			{
				string choice = preset;
				Button opt = new Button
				{
					Content = choice,
					MinWidth = 42,
					Height = 25,
					Margin = new Thickness(2),
					Padding = new Thickness(6, 0, 6, 0),
					Background = new SolidColorBrush(Color.FromRgb(244, 244, 245)),
					Foreground = Brushes.Black,
					BorderBrush = new SolidColorBrush(Color.FromRgb(212, 212, 216)),
					BorderThickness = new Thickness(1),
					FontSize = 11,
					FontWeight = FontWeights.SemiBold,
					Cursor = Cursors.Hand,
					Template = BuildButtonTemplate()
				};
				opt.Click += delegate
				{
					box.Text = choice;
					dropBox.Visibility = Visibility.Collapsed;
					dropBtn.Content = "▾";
					if (activeDropdown == dropBox) { activeDropdown = null; activeDropButton = null; }
					SaveSettings();
				};
				optWrap.Children.Add(opt);
			}
			dropBtn.Click += delegate
			{
				bool opening = dropBox.Visibility != Visibility.Visible;
				if (activeDropdown != null && activeDropdown != dropBox)
				{
					activeDropdown.Visibility = Visibility.Collapsed;
					if (activeDropButton != null) activeDropButton.Content = "▾";
				}
				dropBox.Visibility = opening ? Visibility.Visible : Visibility.Collapsed;
				dropBtn.Content = opening ? "▴" : "▾";
				activeDropdown = opening ? dropBox : null;
				activeDropButton = opening ? dropBtn : null;
			};
			wrapper.Children.Add(dropBox);
			return wrapper;
		}

		private static Button MiniBtn(string text)
		{
			return new Button
			{
				Content = text,
				Width = 26,
				Height = 30,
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
		}

		private static StackPanel BuildFieldGuide()
		{
			StackPanel sp = new StackPanel();
			string[] lines = new[]
			{
				"• Trailing Drawdown Max ($): pon el drawdown maximo de tu cuenta fondeada (ej. 2500). El panel calcula el HWM y el colchon en vivo.",
				"• Max Trades / Racha Perdidas: si llegas al tope o pierdes N seguidas, salta la barra roja y el Cooldown bloquea el revenge trading.",
				"• Consistencia (%): evita que un solo dia supere el % del ciclo (ej. 35%).",
				"• Horario y Noticias: opera solo dentro de HH:mm-HH:mm y bloquea +/- minutos de CPI/FOMC/NFP (edita PropGuardShield\\news_calendar.csv).",
				"• Que esperar: barra verde = colchon sano; ambar = precaucion; barra roja = candado persistente en disco + ordenes canceladas."
			};
			foreach (string l in lines)
			{
				sp.Children.Add(new TextBlock
				{
					Text = l,
					Foreground = Brushes.Black,
					FontSize = 11,
					TextWrapping = TextWrapping.Wrap,
					Margin = new Thickness(0, 0, 0, 4)
				});
			}
			return sp;
		}

		private string ReadStringIni(string key, string fallback)
		{
			string val;
			return loadedIni.TryGetValue(key, out val) && !string.IsNullOrEmpty(val) ? val : fallback;
		}

		private double ReadDoubleIni(string key, double fallback)
		{
			string val;
			double parsed;
			if (loadedIni.TryGetValue(key, out val) && double.TryParse(val, NumberStyles.Any, CultureInfo.InvariantCulture, out parsed))
				return parsed;
			return fallback;
		}

		private static double ParseDouble(TextBox box, double fallback)
		{
			if (box == null) return fallback;
			double parsed;
			return double.TryParse((box.Text ?? "").Replace(',', '.'), NumberStyles.Any, CultureInfo.InvariantCulture, out parsed) ? parsed : fallback;
		}

		private static int ParseInt(TextBox box, int fallback)
		{
			if (box == null) return fallback;
			int parsed;
			return int.TryParse((box.Text ?? "").Trim(), NumberStyles.Integer, CultureInfo.InvariantCulture, out parsed) ? parsed : fallback;
		}

		private static TimeSpan ParseTimeSpan(string raw, TimeSpan fallback)
		{
			TimeSpan ts;
			if (!string.IsNullOrWhiteSpace(raw) && TimeSpan.TryParseExact(raw.Trim(), @"hh\:mm", CultureInfo.InvariantCulture, out ts))
				return ts;
			return fallback;
		}

		private static string CleanFileName(string raw)
		{
			StringBuilder sb = new StringBuilder();
			foreach (char c in (raw ?? "GLOBAL"))
				sb.Append(char.IsLetterOrDigit(c) || c == '_' || c == '-' ? c : '_');
			return sb.Length > 0 ? sb.ToString() : "GLOBAL";
		}

		[NinjaScriptProperty]
		[Display(Name = "Mostrar Panel", Order = 1, GroupName = "1. Panel")]
		public bool MostrarPanel { get; set; }

		[NinjaScriptProperty]
		[Display(Name = "Cuenta Objetivo (vacio = Sim)", Order = 2, GroupName = "1. Panel")]
		public string CuentaObjetivo { get; set; }

		[NinjaScriptProperty]
		[Display(Name = "Modo Trailing Drawdown", Order = 1, GroupName = "2. Trailing Drawdown")]
		public PgsDrawdownMode ModoDrawdown { get; set; }

		[NinjaScriptProperty]
		[Range(50, 500000)]
		[Display(Name = "Trailing Drawdown Max ($)", Order = 2, GroupName = "2. Trailing Drawdown")]
		public double TrailingDrawdownMax { get; set; }

		[NinjaScriptProperty]
		[Range(5, 80)]
		[Display(Name = "Alerta Colchon Minimo (%)", Order = 3, GroupName = "2. Trailing Drawdown")]
		public double ColchonAlertaPct { get; set; }

		[NinjaScriptProperty]
		[Range(1, 100)]
		[Display(Name = "Max Trades por Dia", Order = 1, GroupName = "3. Psicologia")]
		public int MaxTradesDia { get; set; }

		[NinjaScriptProperty]
		[Range(1, 20)]
		[Display(Name = "Max Perdidas Seguidas", Order = 2, GroupName = "3. Psicologia")]
		public int MaxPerdidasSeguidas { get; set; }

		[NinjaScriptProperty]
		[Range(1, 240)]
		[Display(Name = "Minutos de Enfriamiento (Cooldown)", Order = 3, GroupName = "3. Psicologia")]
		public int MinutosCooldown { get; set; }

		[NinjaScriptProperty]
		[Range(10, 100)]
		[Display(Name = "Regla de Consistencia Max (%)", Order = 1, GroupName = "4. Consistencia")]
		public double ReglaConsistenciaPct { get; set; }

		[NinjaScriptProperty]
		[Range(0, 1000000)]
		[Display(Name = "Ganancia Acumulada Inicial ($)", Order = 2, GroupName = "4. Consistencia")]
		public double GananciaCicloInicial { get; set; }

		[NinjaScriptProperty]
		[Display(Name = "Inicio Sesion (HH:mm)", Order = 1, GroupName = "5. Horario y Noticias")]
		public string HoraInicioSesion { get; set; }

		[NinjaScriptProperty]
		[Display(Name = "Fin Sesion (HH:mm)", Order = 2, GroupName = "5. Horario y Noticias")]
		public string HoraFinSesion { get; set; }

		[NinjaScriptProperty]
		[Display(Name = "Filtro Noticias (CPI/FOMC/NFP)", Order = 3, GroupName = "5. Horario y Noticias")]
		public bool FiltroNoticiasActivo { get; set; }

		[NinjaScriptProperty]
		[Range(1, 60)]
		[Display(Name = "Minutos Antes/Despues Noticia", Order = 4, GroupName = "5. Horario y Noticias")]
		public int MinutosAntesDespuesNoticia { get; set; }

		[NinjaScriptProperty]
		[Display(Name = "Cerrar Posiciones al Bloquear", Order = 1, GroupName = "6. Seguridad")]
		public bool CerrarPosicionesAlBloquear { get; set; }

		[NinjaScriptProperty]
		[Display(Name = "Exigir Licencia HWID", Order = 2, GroupName = "6. Seguridad")]
		public bool RequireLicense { get; set; }

		[NinjaScriptProperty]
		[Display(Name = "Permitir Sim Sin Licencia", Order = 3, GroupName = "6. Seguridad")]
		public bool PermitirSimSinLicencia { get; set; }

		[Browsable(false)]
		[XmlIgnore]
		public string ClaveLicenciaSecreto { get; set; }
		#endregion
	}

	internal class PgsAuditEvent
	{
		public DateTime Timestamp { get; set; }
		public string EventType { get; set; }
		public string AccountName { get; set; }
		public string InstrumentName { get; set; }
		public string Detail { get; set; }
		public double Equity { get; set; }
		public double DrawdownBuffer { get; set; }
	}

	internal class PgsNewsItem
	{
		public DateTime Time { get; set; }
		public string Title { get; set; }
		public string Impact { get; set; }
	}
}

#region NinjaScript generated code. Neither change nor remove.
namespace NinjaTrader.NinjaScript.Indicators
{
	public partial class Indicator : NinjaTrader.Gui.NinjaScript.IndicatorRenderBase
	{
		private PropGuardShield[] cachePropGuardShield;
		public PropGuardShield PropGuardShield(bool mostrarPanel, string cuentaObjetivo, PgsDrawdownMode modoDrawdown, double trailingDrawdownMax, double colchonAlertaPct, int maxTradesDia, int maxPerdidasSeguidas, int minutosCooldown, double reglaConsistenciaPct, double gananciaCicloInicial, string horaInicioSesion, string horaFinSesion, bool filtroNoticiasActivo, int minutosAntesDespuesNoticia, bool cerrarPosicionesAlBloquear, bool requireLicense, bool permitirSimSinLicencia)
		{
			return PropGuardShield(Input, mostrarPanel, cuentaObjetivo, modoDrawdown, trailingDrawdownMax, colchonAlertaPct, maxTradesDia, maxPerdidasSeguidas, minutosCooldown, reglaConsistenciaPct, gananciaCicloInicial, horaInicioSesion, horaFinSesion, filtroNoticiasActivo, minutosAntesDespuesNoticia, cerrarPosicionesAlBloquear, requireLicense, permitirSimSinLicencia);
		}

		public PropGuardShield PropGuardShield(ISeries<double> input, bool mostrarPanel, string cuentaObjetivo, PgsDrawdownMode modoDrawdown, double trailingDrawdownMax, double colchonAlertaPct, int maxTradesDia, int maxPerdidasSeguidas, int minutosCooldown, double reglaConsistenciaPct, double gananciaCicloInicial, string horaInicioSesion, string horaFinSesion, bool filtroNoticiasActivo, int minutosAntesDespuesNoticia, bool cerrarPosicionesAlBloquear, bool requireLicense, bool permitirSimSinLicencia)
		{
			if (cachePropGuardShield != null)
				for (int idx = 0; idx < cachePropGuardShield.Length; idx++)
					if (cachePropGuardShield[idx] != null && cachePropGuardShield[idx].MostrarPanel == mostrarPanel && cachePropGuardShield[idx].CuentaObjetivo == cuentaObjetivo && cachePropGuardShield[idx].ModoDrawdown == modoDrawdown && cachePropGuardShield[idx].TrailingDrawdownMax == trailingDrawdownMax && cachePropGuardShield[idx].ColchonAlertaPct == colchonAlertaPct && cachePropGuardShield[idx].MaxTradesDia == maxTradesDia && cachePropGuardShield[idx].MaxPerdidasSeguidas == maxPerdidasSeguidas && cachePropGuardShield[idx].MinutosCooldown == minutosCooldown && cachePropGuardShield[idx].ReglaConsistenciaPct == reglaConsistenciaPct && cachePropGuardShield[idx].GananciaCicloInicial == gananciaCicloInicial && cachePropGuardShield[idx].HoraInicioSesion == horaInicioSesion && cachePropGuardShield[idx].HoraFinSesion == horaFinSesion && cachePropGuardShield[idx].FiltroNoticiasActivo == filtroNoticiasActivo && cachePropGuardShield[idx].MinutosAntesDespuesNoticia == minutosAntesDespuesNoticia && cachePropGuardShield[idx].CerrarPosicionesAlBloquear == cerrarPosicionesAlBloquear && cachePropGuardShield[idx].RequireLicense == requireLicense && cachePropGuardShield[idx].PermitirSimSinLicencia == permitirSimSinLicencia && cachePropGuardShield[idx].EqualsInput(input))
						return cachePropGuardShield[idx];
			return CacheIndicator<PropGuardShield>(new PropGuardShield() { MostrarPanel = mostrarPanel, CuentaObjetivo = cuentaObjetivo, ModoDrawdown = modoDrawdown, TrailingDrawdownMax = trailingDrawdownMax, ColchonAlertaPct = colchonAlertaPct, MaxTradesDia = maxTradesDia, MaxPerdidasSeguidas = maxPerdidasSeguidas, MinutosCooldown = minutosCooldown, ReglaConsistenciaPct = reglaConsistenciaPct, GananciaCicloInicial = gananciaCicloInicial, HoraInicioSesion = horaInicioSesion, HoraFinSesion = horaFinSesion, FiltroNoticiasActivo = filtroNoticiasActivo, MinutosAntesDespuesNoticia = minutosAntesDespuesNoticia, CerrarPosicionesAlBloquear = cerrarPosicionesAlBloquear, RequireLicense = requireLicense, PermitirSimSinLicencia = permitirSimSinLicencia }, input, ref cachePropGuardShield);
		}
	}
}

namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns
{
	public partial class MarketAnalyzerColumn : MarketAnalyzerColumnBase
	{
		public Indicators.PropGuardShield PropGuardShield(bool mostrarPanel, string cuentaObjetivo, PgsDrawdownMode modoDrawdown, double trailingDrawdownMax, double colchonAlertaPct, int maxTradesDia, int maxPerdidasSeguidas, int minutosCooldown, double reglaConsistenciaPct, double gananciaCicloInicial, string horaInicioSesion, string horaFinSesion, bool filtroNoticiasActivo, int minutosAntesDespuesNoticia, bool cerrarPosicionesAlBloquear, bool requireLicense, bool permitirSimSinLicencia)
		{
			return indicator.PropGuardShield(Input, mostrarPanel, cuentaObjetivo, modoDrawdown, trailingDrawdownMax, colchonAlertaPct, maxTradesDia, maxPerdidasSeguidas, minutosCooldown, reglaConsistenciaPct, gananciaCicloInicial, horaInicioSesion, horaFinSesion, filtroNoticiasActivo, minutosAntesDespuesNoticia, cerrarPosicionesAlBloquear, requireLicense, permitirSimSinLicencia);
		}

		public Indicators.PropGuardShield PropGuardShield(ISeries<double> input, bool mostrarPanel, string cuentaObjetivo, PgsDrawdownMode modoDrawdown, double trailingDrawdownMax, double colchonAlertaPct, int maxTradesDia, int maxPerdidasSeguidas, int minutosCooldown, double reglaConsistenciaPct, double gananciaCicloInicial, string horaInicioSesion, string horaFinSesion, bool filtroNoticiasActivo, int minutosAntesDespuesNoticia, bool cerrarPosicionesAlBloquear, bool requireLicense, bool permitirSimSinLicencia)
		{
			return indicator.PropGuardShield(input, mostrarPanel, cuentaObjetivo, modoDrawdown, trailingDrawdownMax, colchonAlertaPct, maxTradesDia, maxPerdidasSeguidas, minutosCooldown, reglaConsistenciaPct, gananciaCicloInicial, horaInicioSesion, horaFinSesion, filtroNoticiasActivo, minutosAntesDespuesNoticia, cerrarPosicionesAlBloquear, requireLicense, permitirSimSinLicencia);
		}
	}
}

namespace NinjaTrader.NinjaScript.Strategies
{
	public partial class Strategy : NinjaTrader.Gui.NinjaScript.StrategyRenderBase
	{
		public Indicators.PropGuardShield PropGuardShield(bool mostrarPanel, string cuentaObjetivo, PgsDrawdownMode modoDrawdown, double trailingDrawdownMax, double colchonAlertaPct, int maxTradesDia, int maxPerdidasSeguidas, int minutosCooldown, double reglaConsistenciaPct, double gananciaCicloInicial, string horaInicioSesion, string horaFinSesion, bool filtroNoticiasActivo, int minutosAntesDespuesNoticia, bool cerrarPosicionesAlBloquear, bool requireLicense, bool permitirSimSinLicencia)
		{
			return indicator.PropGuardShield(Input, mostrarPanel, cuentaObjetivo, modoDrawdown, trailingDrawdownMax, colchonAlertaPct, maxTradesDia, maxPerdidasSeguidas, minutosCooldown, reglaConsistenciaPct, gananciaCicloInicial, horaInicioSesion, horaFinSesion, filtroNoticiasActivo, minutosAntesDespuesNoticia, cerrarPosicionesAlBloquear, requireLicense, permitirSimSinLicencia);
		}

		public Indicators.PropGuardShield PropGuardShield(ISeries<double> input, bool mostrarPanel, string cuentaObjetivo, PgsDrawdownMode modoDrawdown, double trailingDrawdownMax, double colchonAlertaPct, int maxTradesDia, int maxPerdidasSeguidas, int minutosCooldown, double reglaConsistenciaPct, double gananciaCicloInicial, string horaInicioSesion, string horaFinSesion, bool filtroNoticiasActivo, int minutosAntesDespuesNoticia, bool cerrarPosicionesAlBloquear, bool requireLicense, bool permitirSimSinLicencia)
		{
			return indicator.PropGuardShield(input, mostrarPanel, cuentaObjetivo, modoDrawdown, trailingDrawdownMax, colchonAlertaPct, maxTradesDia, maxPerdidasSeguidas, minutosCooldown, reglaConsistenciaPct, gananciaCicloInicial, horaInicioSesion, horaFinSesion, filtroNoticiasActivo, minutosAntesDespuesNoticia, cerrarPosicionesAlBloquear, requireLicense, permitirSimSinLicencia);
		}
	}
}
#endregion

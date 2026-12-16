// Trader Assistant V2 para NinjaTrader 8 (C# 7.3).
// Panel oscuro en secciones. Ninguna orden sale sin Autorizar.
// La ventana "Efectuar operacion" solo sale si Confirmar ordenes esta encendido (apagado por defecto).
// El stop es una orden real: la linea en el grafico es su precio
// y el recuadro dice que esta haciendo (inicial, break even o trailing).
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

public enum Tav2RiskMode { Dinero, Porcentaje }
public enum Tav2TrailMode { Atr, Estructura }
public enum Tav2CopySize { Igual, RiesgoPropio, AsignacionManual }
public enum Tav2CopyStop { Replicada, Local }

namespace NinjaTrader.NinjaScript.Indicators
{
	public class TraderAssistantV2 : Indicator
	{
		#region Barra 1 - Propiedades y estado
		private Grid panel;
		private StackPanel hotbar;
		private DispatcherTimer timer;
		private bool authorized;
		private bool mouseHooked;
		private bool drawingReady;
		private bool qtyPinned;
		private bool selfChecked;
		private Account account;
		private Account hookedAccount;
		private int qty = 1;
		private int tifIndex;
		private int strategyIndex = 2;
		private int dragMode;
		private double lastPrice;
		private double entryPrice;
		private double stopPrice;
		private double sessionVwap;
		private double priorHigh;
		private double priorLow;
		private double liveStopPrice;
		private double anchorFraction = 0.58;
		private string lastMoveText = "";
		private string paintError = "";
		private DateTime lastChangeUtc = DateTime.MinValue;
		private DateTime lastRepairUtc = DateTime.MinValue;
		private DateTime lastPublishUtc = DateTime.MinValue;
		private DateTime lastAlertUtc = DateTime.MinValue;
		private bool alertArmed = true;
		private DateTime lastCopyProtectUtc = DateTime.MinValue;
		private readonly HashSet<string> copiedAccounts = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
		private double vwapPv;
		private double vwapVol;
		private TextBox copyBox;
		private readonly string[] strategyNames = new string[] { "Ninguna", "Stop + Objetivo", "Stop + Objetivo + BE/Trailing" };
		private readonly string[] tifNames = new string[] { "DAY", "GTC" };
		private TradePlan plan;
		private bool useDrawing;
		private bool drawingLimitAtEntry;
		private static readonly SolidColorBrush StopLineBrush = Freeze(Color.FromRgb(220, 38, 38));
		private static readonly SolidColorBrush BeLineBrush = Freeze(Color.FromRgb(2, 132, 199));
		private static readonly SolidColorBrush TrailLineBrush = Freeze(Color.FromRgb(217, 119, 6));
		private static readonly SolidColorBrush EntryLineBrush = Freeze(Color.FromRgb(37, 99, 235));
		private static readonly SolidColorBrush TpLineBrush = Freeze(Color.FromRgb(22, 163, 74));
		private static readonly string[] MicroMapKeys = new string[] { "ES", "NQ", "YM", "RTY", "CL", "GC", "SI", "HG", "6E", "6J", "6B" };
		private static readonly string[] MicroMapValues = new string[] { "MES", "MNQ", "MYM", "M2K", "MCL", "MGC", "SIL", "MHG", "M6E", "M6J", "M6B" };

		private sealed class TradePlan
		{
			public string AccountName;
			public int Sign;
			public double StopPts;
			public double TargetPts;
			public double[] Ratios;
			public int[] Weights;
			public bool Manage;
			public bool Protected;
			public bool BreakEvenDone;
			public bool TrailingOn;
			public double Entry;
			public double RealizedAtEntry;
			public double AtrPts;
			public double RiskUsd;
			public double PlannedR;
			public int Contracts;
			public DateTime OpenedUtc;
			public string Phase = "inicial";
		}

		private sealed class SizeQuote
		{
			public int Contracts;
			public int MicroContracts;
			public string MicroRoot = "";
			public double RiskPer;
			public double RiskTotal;
			public double Budget;
			public double Scale = 1;
			public string Block = "";
		}

		[NinjaScriptProperty]
		[Display(Name = "Mostrar panel", GroupName = "Trader Assistant V2", Order = 0)]
		public bool MostrarPanel { get; set; }

		[NinjaScriptProperty]
		[Display(Name = "Mostrar plano", GroupName = "Trader Assistant V2", Order = 1)]
		public bool MostrarPlano { get; set; }

		[NinjaScriptProperty]
		[Display(Name = "Usar el plano en los botones", GroupName = "Trader Assistant V2", Order = 2)]
		public bool UsarDibujo { get; set; }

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
		[Range(0, 20)]
		[Display(Name = "Break even: ticks extra", GroupName = "Estrategia", Order = 5)]
		public int BeOffsetTicks { get; set; }

		[NinjaScriptProperty]
		[Display(Name = "Break even al tocar TP1", GroupName = "Estrategia", Order = 6)]
		public bool BeEnTp1 { get; set; }

		[NinjaScriptProperty]
		[Range(0.5, 10)]
		[Display(Name = "Trailing desde (R)", GroupName = "Estrategia", Order = 7)]
		public double TrailingDesdeR { get; set; }

		[NinjaScriptProperty]
		[Range(0.2, 5)]
		[Display(Name = "Distancia trailing (R)", GroupName = "Estrategia", Order = 8)]
		public double DistanciaTrailingR { get; set; }

		[NinjaScriptProperty]
		[Display(Name = "Gestion automatica del stop", GroupName = "Estrategia", Order = 9)]
		public bool GestionAutomatica { get; set; }

		[NinjaScriptProperty]
		[Display(Name = "Trailing", GroupName = "Estrategia", Order = 10)]
		public Tav2TrailMode ModoTrailing { get; set; }

		[NinjaScriptProperty]
		[Range(1, 20)]
		[Display(Name = "Velas del trailing por estructura", GroupName = "Estrategia", Order = 11)]
		public int TrailBarras { get; set; }

		[NinjaScriptProperty]
		[Display(Name = "Riesgo", GroupName = "Riesgo", Order = 1)]
		public Tav2RiskMode ModoRiesgo { get; set; }

		[NinjaScriptProperty]
		[Range(1, 1000000)]
		[Display(Name = "Riesgo en dinero", GroupName = "Riesgo", Order = 2)]
		public double RiesgoDinero { get; set; }

		[NinjaScriptProperty]
		[Range(0.01, 100)]
		[Display(Name = "Riesgo en % de la cuenta", GroupName = "Riesgo", Order = 3)]
		public double RiesgoPorcentaje { get; set; }

		[NinjaScriptProperty]
		[Range(0, 500)]
		[Display(Name = "Tope de contratos (0 = sin tope)", GroupName = "Riesgo", Order = 4)]
		public int MaxContratos { get; set; }

		[NinjaScriptProperty]
		[Display(Name = "Cantidad automatica al mover el plano", GroupName = "Riesgo", Order = 5)]
		public bool AutoCantidad { get; set; }

		[NinjaScriptProperty]
		[Display(Name = "Poner la cantidad en Chart Trader", GroupName = "Riesgo", Order = 6)]
		public bool AutoChartTrader { get; set; }

		[NinjaScriptProperty]
		[Display(Name = "Confirmar ordenes", GroupName = "Ejecucion", Order = 1)]
		public bool ConfirmarOrdenes { get; set; }

		[NinjaScriptProperty]
		[Display(Name = "Sugerir micro si el estandar da 0", GroupName = "Riesgo", Order = 7)]
		public bool SugerirMicro { get; set; }

		[NinjaScriptProperty]
		[Range(0, 1000)]
		[Display(Name = "Comision por lado y contrato", GroupName = "Costos", Order = 1)]
		public double ComisionPorLado { get; set; }

		[NinjaScriptProperty]
		[Range(0, 100)]
		[Display(Name = "Slippage en ticks (ida y vuelta se suma al riesgo)", GroupName = "Costos", Order = 2)]
		public int SlippageTicks { get; set; }

		[NinjaScriptProperty]
		[Range(0, 1000000)]
		[Display(Name = "Perdida maxima diaria (0 = off)", GroupName = "Fondeo", Order = 1)]
		public double PerdidaMaximaDiaria { get; set; }

		[NinjaScriptProperty]
		[Range(0, 1000000)]
		[Display(Name = "Trailing drawdown maximo (0 = off)", GroupName = "Fondeo", Order = 2)]
		public double TrailingDrawdownMax { get; set; }

		[NinjaScriptProperty]
		[Display(Name = "TP1 activo", GroupName = "Objetivos", Order = 1)]
		public bool Tp1On { get; set; }
		[NinjaScriptProperty]
		[Range(0.1, 50)]
		[Display(Name = "TP1 ratio", GroupName = "Objetivos", Order = 2)]
		public double Tp1R { get; set; }
		[NinjaScriptProperty]
		[Range(0, 100)]
		[Display(Name = "TP1 % contratos", GroupName = "Objetivos", Order = 3)]
		public int Tp1Pct { get; set; }
		[NinjaScriptProperty]
		[Display(Name = "TP2 activo", GroupName = "Objetivos", Order = 4)]
		public bool Tp2On { get; set; }
		[NinjaScriptProperty]
		[Range(0.1, 50)]
		[Display(Name = "TP2 ratio", GroupName = "Objetivos", Order = 5)]
		public double Tp2R { get; set; }
		[NinjaScriptProperty]
		[Range(0, 100)]
		[Display(Name = "TP2 % contratos", GroupName = "Objetivos", Order = 6)]
		public int Tp2Pct { get; set; }
		[NinjaScriptProperty]
		[Display(Name = "TP3 activo", GroupName = "Objetivos", Order = 7)]
		public bool Tp3On { get; set; }
		[NinjaScriptProperty]
		[Range(0.1, 50)]
		[Display(Name = "TP3 ratio", GroupName = "Objetivos", Order = 8)]
		public double Tp3R { get; set; }
		[NinjaScriptProperty]
		[Range(0, 100)]
		[Display(Name = "TP3 % contratos", GroupName = "Objetivos", Order = 9)]
		public int Tp3Pct { get; set; }
		[NinjaScriptProperty]
		[Display(Name = "TP4 activo", GroupName = "Objetivos", Order = 10)]
		public bool Tp4On { get; set; }
		[NinjaScriptProperty]
		[Range(0.1, 50)]
		[Display(Name = "TP4 ratio", GroupName = "Objetivos", Order = 11)]
		public double Tp4R { get; set; }
		[NinjaScriptProperty]
		[Range(0, 100)]
		[Display(Name = "TP4 % contratos", GroupName = "Objetivos", Order = 12)]
		public int Tp4Pct { get; set; }
		[NinjaScriptProperty]
		[Display(Name = "TP5 activo", GroupName = "Objetivos", Order = 13)]
		public bool Tp5On { get; set; }
		[NinjaScriptProperty]
		[Range(0.1, 50)]
		[Display(Name = "TP5 ratio", GroupName = "Objetivos", Order = 14)]
		public double Tp5R { get; set; }
		[NinjaScriptProperty]
		[Range(0, 100)]
		[Display(Name = "TP5 % contratos", GroupName = "Objetivos", Order = 15)]
		public int Tp5Pct { get; set; }

		[NinjaScriptProperty]
		[Display(Name = "Texto a la derecha", GroupName = "Visual", Order = 1)]
		public bool TextoALaDerecha { get; set; }
		[NinjaScriptProperty]
		[Display(Name = "Sombra de stop y objetivo", GroupName = "Visual", Order = 2)]
		public bool SombraActiva { get; set; }
		[NinjaScriptProperty]
		[Range(5, 80)]
		[Display(Name = "Opacidad de la sombra", GroupName = "Visual", Order = 3)]
		public int OpacidadSombra { get; set; }
		[NinjaScriptProperty]
		[Display(Name = "Ver contratos", GroupName = "Visual", Order = 4)]
		public bool VerContratos { get; set; }
		[NinjaScriptProperty]
		[Display(Name = "Ver % de riesgo", GroupName = "Visual", Order = 5)]
		public bool VerPorcentaje { get; set; }
		[NinjaScriptProperty]
		[Display(Name = "Ver dinero por contrato", GroupName = "Visual", Order = 6)]
		public bool VerDineroContrato { get; set; }
		[NinjaScriptProperty]
		[Display(Name = "Ver dinero total", GroupName = "Visual", Order = 7)]
		public bool VerDineroTotal { get; set; }
		[NinjaScriptProperty]
		[Display(Name = "Ver puntos", GroupName = "Visual", Order = 8)]
		public bool VerPuntos { get; set; }
		[NinjaScriptProperty]
		[Display(Name = "Ver ticks", GroupName = "Visual", Order = 9)]
		public bool VerTicks { get; set; }
		[NinjaScriptProperty]
		[Display(Name = "Ver precios", GroupName = "Visual", Order = 10)]
		public bool VerPrecios { get; set; }
		[NinjaScriptProperty]
		[Display(Name = "Ver ratios", GroupName = "Visual", Order = 11)]
		public bool VerRatios { get; set; }
		[NinjaScriptProperty]
		[Display(Name = "Ver etiquetas", GroupName = "Visual", Order = 12)]
		public bool VerEtiquetas { get; set; }

		[XmlIgnore]
		[Display(Name = "Color entrada", GroupName = "Visual", Order = 20)]
		public Brush ColorEntrada { get; set; }
		[Browsable(false)]
		public string ColorEntradaHex { get { return BrushHex(ColorEntrada, "2563EB"); } set { ColorEntrada = HexBrush(value, 37, 99, 235); } }
		[XmlIgnore]
		[Display(Name = "Color stop", GroupName = "Visual", Order = 21)]
		public Brush ColorStop { get; set; }
		[Browsable(false)]
		public string ColorStopHex { get { return BrushHex(ColorStop, "DC2626"); } set { ColorStop = HexBrush(value, 220, 38, 38); } }
		[XmlIgnore]
		[Display(Name = "Color objetivo", GroupName = "Visual", Order = 22)]
		public Brush ColorObjetivo { get; set; }
		[Browsable(false)]
		public string ColorObjetivoHex { get { return BrushHex(ColorObjetivo, "16A34A"); } set { ColorObjetivo = HexBrush(value, 22, 163, 74); } }

		[NinjaScriptProperty]
		[Display(Name = "Iman a high/low/VWAP", GroupName = "Contexto", Order = 1)]
		public bool ImanActivo { get; set; }
		[NinjaScriptProperty]
		[Range(1, 80)]
		[Display(Name = "Iman: distancia en ticks", GroupName = "Contexto", Order = 2)]
		public int ImanTicks { get; set; }
		[NinjaScriptProperty]
		[Range(0, 40)]
		[Display(Name = "Margen del stop al imantar (ticks)", GroupName = "Contexto", Order = 3)]
		public int MargenTicks { get; set; }
		[NinjaScriptProperty]
		[Range(1, 200)]
		[Display(Name = "Alerta de proximidad (ticks)", GroupName = "Contexto", Order = 4)]
		public int AlertTicks { get; set; }
		[NinjaScriptProperty]
		[Display(Name = "Alertas de proximidad", GroupName = "Contexto", Order = 5)]
		public bool AlertasActivas { get; set; }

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

		[NinjaScriptProperty]
		[Display(Name = "Activar copytrading", GroupName = "Copytrading", Order = 1)]
		public bool ActivarCopytrading { get; set; }

		[NinjaScriptProperty]
		[Display(Name = "Cuentas seguidoras (Sim102 o Sim102:2)", GroupName = "Copytrading", Order = 2)]
		public string CuentasSeguidoras { get; set; }

		[NinjaScriptProperty]
		[Display(Name = "Tamano de las seguidoras", GroupName = "Copytrading", Order = 3)]
		public Tav2CopySize TamanoCopia { get; set; }

		[NinjaScriptProperty]
		[Display(Name = "Stop de las seguidoras", GroupName = "Copytrading", Order = 4)]
		public Tav2CopyStop StopCopia { get; set; }

		[NinjaScriptProperty]
		[Range(0, 500)]
		[Display(Name = "Tope por seguidora (0 = sin tope)", GroupName = "Copytrading", Order = 5)]
		public int TopeCopia { get; set; }

		protected override void OnStateChange()
		{
			if (State == State.SetDefaults)
			{
				Name = "Trader Assistant V2";
				Description = "Panel oscuro por secciones. No envia ordenes sin autorizar. La confirmacion es opcional y viene apagada.";
				Calculate = Calculate.OnEachTick;
				IsOverlay = true;
				DisplayInDataBox = false;
				DrawOnPricePanel = true;
				IsSuspendedWhileInactive = false;
				PaintPriceMarkers = false;
				MostrarPanel = true;
				MostrarPlano = true;
				UsarDibujo = true;
				PeriodoAtr = 14;
				MultiplicadorStop = 1.5;
				RiesgoBeneficio = 2;
				BreakEvenEnR = 1;
				BeOffsetTicks = 1;
				BeEnTp1 = true;
				TrailingDesdeR = 1.5;
				DistanciaTrailingR = 1;
				GestionAutomatica = true;
				ModoTrailing = Tav2TrailMode.Atr;
				TrailBarras = 3;
				ModoRiesgo = Tav2RiskMode.Porcentaje;
				RiesgoDinero = 200;
				RiesgoPorcentaje = 0.5;
				MaxContratos = 0;
				AutoCantidad = true;
				AutoChartTrader = true;
				ConfirmarOrdenes = false;
				SugerirMicro = true;
				ComisionPorLado = 0;
				SlippageTicks = 0;
				PerdidaMaximaDiaria = 0;
				TrailingDrawdownMax = 0;
				Tp1On = true; Tp1R = 1; Tp1Pct = 50;
				Tp2On = true; Tp2R = 2; Tp2Pct = 30;
				Tp3On = true; Tp3R = 3; Tp3Pct = 20;
				Tp4On = false; Tp4R = 4; Tp4Pct = 0;
				Tp5On = false; Tp5R = 5; Tp5Pct = 0;
				TextoALaDerecha = true;
				SombraActiva = true;
				OpacidadSombra = 28;
				VerContratos = true;
				VerPorcentaje = false;
				VerDineroContrato = false;
				VerDineroTotal = true;
				VerPuntos = false;
				VerTicks = true;
				VerPrecios = true;
				VerRatios = true;
				VerEtiquetas = true;
				ColorEntrada = HexBrush("2563EB", 37, 99, 235);
				ColorStop = HexBrush("DC2626", 220, 38, 38);
				ColorObjetivo = HexBrush("16A34A", 22, 163, 74);
				ImanActivo = false;
				ImanTicks = 8;
				MargenTicks = 1;
				AlertTicks = 8;
				AlertasActivas = true;
				AtrMinimoTicks = 0;
				AtrMaximoTicks = 0;
				AvisarFueraDeSesion = true;
				ActivarCopytrading = false;
				CuentasSeguidoras = "";
				TamanoCopia = Tav2CopySize.Igual;
				StopCopia = Tav2CopyStop.Replicada;
				TopeCopia = 0;
			}
			else if (State == State.DataLoaded)
			{
				LoadDefaults();
				EnsureAtmFile();
			}
			else if (State == State.Realtime)
			{
				authorized = false;
				string math = SelfCheck();
				if (math != "") SetStatus("Error interno de calculo: " + math);
				HookMouse();
				if (ChartControl != null)
					ChartControl.Dispatcher.InvokeAsync(new Action(BuildPanel));
			}
			else if (State == State.Terminated)
			{
				UnhookMouse();
				HookAccount(null);
				ClearDrawings();
				if (ChartControl != null)
					ChartControl.Dispatcher.InvokeAsync(new Action(DestroyPanel));
			}
		}

		protected override void OnBarUpdate()
		{
			if (CurrentBar < 0) return;
			lastPrice = Close[0];
			if (CurrentBar >= 1)
			{
				priorHigh = High[1];
				priorLow = Low[1];
			}
			UpdateVwap();
		}

		private void UpdateVwap()
		{
			try
			{
				if (Bars == null || CurrentBar < 0) return;
				if (Bars.IsFirstBarOfSession || CurrentBar == 0)
				{
					vwapPv = 0;
					vwapVol = 0;
				}
				double typical = (High[0] + Low[0] + Close[0]) / 3.0;
				double vol = Volume[0] > 0 ? Volume[0] : 1;
				vwapPv += typical * vol;
				vwapVol += vol;
				sessionVwap = vwapVol > 0 ? vwapPv / vwapVol : 0;
			}
			catch (Exception)
			{
				sessionVwap = 0;
			}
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
				+ "El stop es una orden real. En el grafico veras su linea y un texto que dice si esta inicial, en break even o en trailing.\n\n"
				+ (ConfirmarOrdenes
					? "La confirmacion de cada orden esta encendida. La autorizacion se pierde al recargar el indicador."
					: "La confirmacion esta apagada: cada clic envia la orden. La autorizacion se pierde al recargar el indicador.");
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
			if (authLabel != null) authLabel.Text = !authorized
				? "Sin autorizacion: los botones estan bloqueados."
				: (ConfirmarOrdenes ? "Cada orden pedira confirmacion. El stop se dibuja al enviarse." : "Un clic envia la orden. El stop se dibuja al enviarse.");
			foreach (Button b in actionButtons) b.IsEnabled = authorized;
		}
		#endregion

		#region Barra 3 - Panel oscuro
		private readonly List<Button> actionButtons = new List<Button>();
		private TextBlock stateText;
		private TextBlock pnlText;
		private TextBlock qtyText;
		private TextBlock stopStory;
		private TextBlock hotStop;
		private AccountSelector accountPicker;
		private bool accountPickGuard;
		private Button tifButton;
		private Button strategyButton;
		private TextBlock statusText;
		private TextBlock clockText;
		private TextBlock clockMarkets;
		private TextBlock planText;
		private TextBlock coachText;
		private static readonly Brush PanelBg = MistBackground();
		private static readonly Brush MistVeil = Freeze(Color.FromRgb(45, 45, 45));
		private static readonly Brush LineBrush = Freeze(Color.FromRgb(69, 69, 69));

		private Border Fold(string title, bool open, UIElement body)
		{
			TextBlock arrow = new TextBlock { Text = open ? "▾" : "▸", Foreground = Brushes.White, FontSize = 12, Margin = new Thickness(0, 0, 6, 0), VerticalAlignment = VerticalAlignment.Center };
			TextBlock label = new TextBlock { Text = title, Foreground = Brushes.White, FontSize = 12, FontWeight = FontWeights.SemiBold, VerticalAlignment = VerticalAlignment.Center };
			StackPanel head = new StackPanel { Orientation = Orientation.Horizontal };
			head.Children.Add(arrow);
			head.Children.Add(label);
			Border header = new Border
			{
				Background = Freeze(Color.FromRgb(50, 50, 50)),
				Padding = new Thickness(8, 6, 8, 6),
				Margin = new Thickness(0, 4, 0, 0),
				CornerRadius = new CornerRadius(4),
				Cursor = Cursors.Hand,
				Child = head
			};
			Border box = new Border { Child = body, Visibility = open ? Visibility.Visible : Visibility.Collapsed, Margin = new Thickness(2, 4, 0, 2) };
			header.MouseLeftButtonDown += delegate
			{
				bool show = box.Visibility != Visibility.Visible;
				box.Visibility = show ? Visibility.Visible : Visibility.Collapsed;
				arrow.Text = show ? "▾" : "▸";
			};
			StackPanel wrap = new StackPanel();
			wrap.Children.Add(header);
			wrap.Children.Add(box);
			return new Border { Child = wrap, Margin = new Thickness(0, 2, 0, 2) };
		}

		private void BuildPanel()
		{
			if (!MostrarPanel || ChartControl == null || panel != null) return;
			account = PickAccount();
			HookAccount(account);
			panel = new Grid { Width = 248, Margin = new Thickness(12, 12, 0, 0), HorizontalAlignment = HorizontalAlignment.Left, VerticalAlignment = VerticalAlignment.Top };
			Border card = new Border { Background = PanelBg, BorderBrush = SkinBrush("BorderThinBrush", LineBrush), BorderThickness = new Thickness(1), CornerRadius = new CornerRadius(8), Padding = new Thickness(2) };
			card.SetValue(TextElement.FontFamilyProperty, new FontFamily("Segoe UI"));
			StackPanel stack = new StackPanel();

			Border header = new Border { Background = PanelBg, Padding = new Thickness(0, 0, 0, 6), Cursor = Cursors.SizeAll };
			header.MouseLeftButtonDown += DragPanel;
			StackPanel head = new StackPanel();
			head.Children.Add(new TextBlock { Text = "Trader Assistant V2 · " + Instrument.MasterInstrument.Name, Foreground = Brushes.White, FontWeight = FontWeights.Bold, FontSize = 13 });
			clockText = new TextBlock { Foreground = new SolidColorBrush(Color.FromRgb(200, 200, 200)), FontSize = 10.5, Margin = new Thickness(0, 2, 0, 0), TextWrapping = TextWrapping.Wrap };
			head.Children.Add(clockText);
			header.Child = head;
			stack.Children.Add(header);

			authButton = DarkButton("Autorizar", Color.FromRgb(185, 28, 28));
			authButton.Click += delegate { ToggleAuthorization(); };
			stack.Children.Add(authButton);
			authLabel = new TextBlock { Foreground = new SolidColorBrush(Color.FromRgb(200, 200, 200)), FontSize = 10, Margin = new Thickness(0, 3, 0, 6), TextWrapping = TextWrapping.Wrap };
			stack.Children.Add(authLabel);

			stack.Children.Add(Caption("Que hace el stop"));
			Border stopBox = new Border
			{
				Background = Freeze(Color.FromRgb(20, 20, 22)),
				BorderBrush = StopLineBrush,
				BorderThickness = new Thickness(3, 0, 0, 0),
				Padding = new Thickness(8, 6, 8, 6),
				Margin = new Thickness(2, 0, 2, 4),
				CornerRadius = new CornerRadius(4)
			};
			stopStory = new TextBlock { Foreground = Brushes.White, FontSize = 11.5, TextWrapping = TextWrapping.Wrap, Text = "Sin posicion. La linea roja del plano es el stop que se enviara al confirmar." };
			stopBox.Child = stopStory;
			stack.Children.Add(stopBox);
			stack.Children.Add(new TextBlock
			{
				Text = "Linea roja = stop real. Azul punteada = break even. Naranja = trailing. Este recuadro dice el ultimo cambio.",
				Foreground = new SolidColorBrush(Color.FromRgb(200, 200, 200)),
				FontSize = 10,
				TextWrapping = TextWrapping.Wrap,
				Margin = new Thickness(2, 0, 2, 6)
			});

			StackPanel exec = new StackPanel();
			exec.Children.Add(PairRow(OrderButton("Buy Mkt", "BuyMkt"), OrderButton("Sell Mkt", "SellMkt")));
			exec.Children.Add(PairRow(OrderButton("Buy Lmt", "BuyLmt"), OrderButton("Sell Lmt", "SellLmt")));
			exec.Children.Add(PairRow(OrderButton("Buy Ask", "BuyAsk"), OrderButton("Sell Ask", "SellAsk")));
			exec.Children.Add(PairRow(OrderButton("Buy Bid", "BuyBid"), OrderButton("Sell Bid", "SellBid")));
			exec.Children.Add(PairRow(OrderButton("Rev", "Rev"), OrderButton("Close", "Close")));

			stateText = new TextBlock { Text = "Flat", Foreground = Brushes.White, FontSize = 12, HorizontalAlignment = HorizontalAlignment.Center };
			pnlText = new TextBlock { Text = "$ 0.00", Foreground = Brushes.White, FontWeight = FontWeights.Bold, FontSize = 13, HorizontalAlignment = HorizontalAlignment.Center };
			Border pnlBox = new Border { Background = Freeze(Color.FromRgb(20, 20, 22)), BorderBrush = LineBrush, BorderThickness = new Thickness(1), Padding = new Thickness(4), Margin = new Thickness(0, 6, 0, 6) };
			StackPanel pnlStack = new StackPanel();
			pnlStack.Children.Add(stateText);
			pnlStack.Children.Add(pnlText);
			pnlBox.Child = pnlStack;
			exec.Children.Add(pnlBox);

			exec.Children.Add(Caption("Instrumento"));
			exec.Children.Add(ReadOnlyCell(Instrument.FullName));
			accountPicker = new AccountSelector { Margin = new Thickness(2, 2, 2, 4) };
			accountPicker.SelectionChanged += delegate { OnAccountPicked(); };
			if (account != null) accountPicker.DesiredAccount = account.Name;
			accountPicker.ToolTip = "Elige la cuenta como en el Control Center. Solo cambia si no hay posicion ni ordenes abiertas.";
			exec.Children.Add(Caption("Cuenta"));
			exec.Children.Add(accountPicker);
			tifButton = DarkButton(tifNames[tifIndex], Color.FromRgb(58, 58, 58));
			tifButton.Click += delegate { tifIndex = (tifIndex + 1) % tifNames.Length; tifButton.Content = tifNames[tifIndex]; };
			exec.Children.Add(Caption("TIF (clic para cambiar)"));
			exec.Children.Add(tifButton);

			Button minus = DarkButton("-", Color.FromRgb(58, 58, 58));
			Button plus = DarkButton("+", Color.FromRgb(58, 58, 58));
			qtyText = new TextBlock { Text = qty.ToString(CultureInfo.InvariantCulture), Foreground = Brushes.White, FontWeight = FontWeights.Bold, FontSize = 14, HorizontalAlignment = HorizontalAlignment.Center, VerticalAlignment = VerticalAlignment.Center };
			minus.Click += delegate { if (qty > 1) qty--; qtyPinned = true; qtyText.Text = qty.ToString(CultureInfo.InvariantCulture); };
			plus.Click += delegate { if (qty < 500) qty++; qtyPinned = true; qtyText.Text = qty.ToString(CultureInfo.InvariantCulture); };
			Grid qtyRow = new Grid { Margin = new Thickness(0, 2, 0, 0) };
			qtyRow.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(44) });
			qtyRow.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
			qtyRow.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(44) });
			Grid.SetColumn(minus, 0); Grid.SetColumn(qtyText, 1); Grid.SetColumn(plus, 2);
			qtyRow.Children.Add(minus); qtyRow.Children.Add(qtyText); qtyRow.Children.Add(plus);
			exec.Children.Add(Caption("Cantidad (el plano la actualiza si no la fijas con +/-)"));
			exec.Children.Add(qtyRow);
			exec.Children.Add(SwitchButton("Confirmar ON", "Confirmar OFF", delegate { return ConfirmarOrdenes; }, delegate(bool v) { ConfirmarOrdenes = v; RefreshAuthState(); }));
			stack.Children.Add(Fold("Ejecucion", true, exec));

			StackPanel more = new StackPanel();
			strategyButton = DarkButton(strategyNames[strategyIndex], Color.FromRgb(58, 58, 58));
			strategyButton.Click += delegate { strategyIndex = (strategyIndex + 1) % strategyNames.Length; strategyButton.Content = strategyNames[strategyIndex]; RefreshPlanText(); };
			more.Children.Add(Caption("Estrategia (clic para cambiar)"));
			more.Children.Add(strategyButton);
			planText = new TextBlock { Foreground = new SolidColorBrush(Color.FromRgb(200, 200, 200)), FontSize = 10, Margin = new Thickness(0, 3, 0, 0), TextWrapping = TextWrapping.Wrap };
			more.Children.Add(planText);

			Button copyToggle = DarkButton(ActivarCopytrading ? "Copytrading ON" : "Copytrading OFF", Color.FromRgb(0, 120, 212));
			copyToggle.Click += delegate
			{
				ActivarCopytrading = !ActivarCopytrading;
				copyToggle.Content = ActivarCopytrading ? "Copytrading ON" : "Copytrading OFF";
				if (copyBox != null) CuentasSeguidoras = copyBox.Text ?? "";
				SetStatus(ActivarCopytrading ? "Copytrading activo. Las seguidoras reciben la misma orden." : "Copytrading apagado. Solo opera la cuenta del panel.");
			};
			more.Children.Add(Caption("Copytrading (igual, riesgo propio o Nombre:cantidad)"));
			more.Children.Add(copyToggle);
			copyBox = new TextBox
			{
				Text = CuentasSeguidoras ?? "",
				Background = Freeze(Color.FromRgb(32, 32, 32)),
				Foreground = Freeze(Color.FromRgb(255, 255, 255)),
				BorderBrush = LineBrush,
				BorderThickness = new Thickness(1),
				Padding = new Thickness(6, 4, 6, 4),
				Margin = new Thickness(2, 2, 2, 0),
				FontSize = 12,
				CaretBrush = Brushes.White
			};
			copyBox.TextChanged += delegate { CuentasSeguidoras = copyBox.Text ?? ""; };
			more.Children.Add(copyBox);
			more.Children.Add(PairRow(
				CycleButton(CopySizeLabel, delegate { TamanoCopia = TamanoCopia == Tav2CopySize.Igual ? Tav2CopySize.RiesgoPropio : TamanoCopia == Tav2CopySize.RiesgoPropio ? Tav2CopySize.AsignacionManual : Tav2CopySize.Igual; }),
				CycleButton(CopyStopLabel, delegate { StopCopia = StopCopia == Tav2CopyStop.Replicada ? Tav2CopyStop.Local : Tav2CopyStop.Replicada; })));
			TextBox topeCopia = NumBox(TopeCopia.ToString(CultureInfo.InvariantCulture));
			OnNum(topeCopia, delegate(double v) { TopeCopia = (int)v; });
			more.Children.Add(Caption("Tope por seguidora (0 = sin tope)"));
			more.Children.Add(topeCopia);

			StackPanel stopFold = new StackPanel();
			StackPanel hours = new StackPanel();
			clockMarkets = new TextBlock { Foreground = new SolidColorBrush(Color.FromRgb(200, 200, 200)), FontSize = 10.5, TextWrapping = TextWrapping.Wrap, Margin = new Thickness(2, 2, 2, 4) };
			hours.Children.Add(clockMarkets);
			AddTradingFunctions(stopFold, hours, more);
			stack.Children.Add(Fold("Gestion de stop", false, stopFold));
			stack.Children.Add(Fold("Horarios y limites", false, hours));
			stack.Children.Add(Fold("Ajustes", false, more));

			Button save = DarkButton("Guardar como predeterminado", Color.FromRgb(58, 58, 58));
			save.Click += delegate { SaveDefaults(); SetStatus("Plantilla guardada. La proxima vez que cargues el indicador usa estos valores."); };
			save.FontSize = 11;
			stack.Children.Add(save);

			stack.Children.Add(new Border { Height = 1, Background = LineBrush, Margin = new Thickness(0, 8, 0, 6) });
			coachText = new TextBlock { Foreground = new SolidColorBrush(Color.FromRgb(212, 212, 216)), FontSize = 10, TextWrapping = TextWrapping.Wrap };
			stack.Children.Add(coachText);
			Button applyTip = DarkButton("Aplicar sugerencia (con confirmacion)", Color.FromRgb(58, 58, 58));
			applyTip.Click += delegate { ApplySuggestion(); };
			applyTip.FontSize = 10;
			stack.Children.Add(applyTip);
			statusText = new TextBlock { Foreground = Brushes.White, FontSize = 10.5, Margin = new Thickness(0, 6, 0, 0), TextWrapping = TextWrapping.Wrap };
			stack.Children.Add(statusText);

			Border veil = new Border { Background = MistVeil, CornerRadius = new CornerRadius(10), Padding = new Thickness(8) };
			veil.Child = new ScrollViewer { Content = stack, VerticalScrollBarVisibility = ScrollBarVisibility.Auto, MaxHeight = 740, Background = Brushes.Transparent };
			card.Child = veil;
			panel.Children.Add(card);
			UserControlCollection.Add(panel);
			BuildHotbar();
			RefreshAuthState();
			RefreshPlanText();
			RefreshCoach();
			timer = new DispatcherTimer { Interval = TimeSpan.FromMilliseconds(300) };
			timer.Tick += delegate { Pulse(); };
			timer.Start();
			SetStatus("Pulsa Autorizar. Arrastra la linea roja del plano para el stop: la cantidad y el texto se actualizan.");
		}

		private void BuildHotbar()
		{
			if (ChartControl == null || hotbar != null) return;
			hotbar = new StackPanel { Orientation = Orientation.Vertical, Width = 210, HorizontalAlignment = HorizontalAlignment.Left, VerticalAlignment = VerticalAlignment.Top };
			Border box = new Border { Background = PanelBg, BorderBrush = SkinBrush("BorderThinBrush", LineBrush), BorderThickness = new Thickness(1), CornerRadius = new CornerRadius(8), Padding = new Thickness(2) };
			Border hotVeil = new Border { Background = MistVeil, CornerRadius = new CornerRadius(8), Padding = new Thickness(6) };
			StackPanel inner = new StackPanel();
			hotStop = new TextBlock { Foreground = Brushes.White, FontSize = 11, TextWrapping = TextWrapping.Wrap, Margin = new Thickness(0, 0, 0, 4), Text = "Stop del plano" };
			inner.Children.Add(hotStop);
			Button buyM = DarkButton("Buy Mkt", Color.FromRgb(21, 128, 61));
			Button buyL = DarkButton("Buy Lmt", Color.FromRgb(21, 128, 61));
			Button sellM = DarkButton("Sell Mkt", Color.FromRgb(185, 28, 28));
			Button sellL = DarkButton("Sell Lmt", Color.FromRgb(185, 28, 28));
			buyM.Click += delegate { LaunchDrawing(true, true); };
			buyL.Click += delegate { LaunchDrawing(true, false); };
			sellM.Click += delegate { LaunchDrawing(false, true); };
			sellL.Click += delegate { LaunchDrawing(false, false); };
			foreach (Button b in new Button[] { buyM, buyL, sellM, sellL }) actionButtons.Add(b);
			inner.Children.Add(PairRow(buyM, buyL));
			inner.Children.Add(PairRow(sellM, sellL));
			hotVeil.Child = inner;
			box.Child = hotVeil;
			hotbar.Children.Add(box);
			UserControlCollection.Add(hotbar);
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
			if (hotbar != null)
			{
				UserControlCollection.Remove(hotbar);
				hotbar = null;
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
				panel.Margin = new Thickness(Math.Max(0, origin.Left + now.X - start.X), Math.Max(0, origin.Top + now.Y - start.Y), 0, 0);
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
			Button b = DarkButton(text, Color.FromRgb(58, 58, 58));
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
			border.SetValue(Border.CornerRadiusProperty, new CornerRadius(4));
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
			return new TextBlock { Text = text, Foreground = new SolidColorBrush(Color.FromRgb(200, 200, 200)), FontSize = 10, Margin = new Thickness(2, 6, 0, 1) };
		}

		private string CopySizeLabel()
		{
			if (TamanoCopia == Tav2CopySize.RiesgoPropio) return "Copia: riesgo";
			if (TamanoCopia == Tav2CopySize.AsignacionManual) return "Copia: manual";
			return "Copia: igual";
		}

		private string CopyStopLabel()
		{
			return StopCopia == Tav2CopyStop.Local ? "Stop: local" : "Stop: replicado";
		}

		private Button CycleButton(Func<string> label, Action step)
		{
			Button b = DarkButton(label(), Color.FromRgb(0, 120, 212));
			b.Click += delegate { step(); b.Content = label(); RefreshPlanText(); RequestPaint(); };
			return b;
		}

		private Button SwitchButton(string onText, string offText, Func<bool> read, Action<bool> write)
		{
			Button b = DarkButton(read() ? onText : offText, read() ? Color.FromRgb(0, 120, 212) : Color.FromRgb(58, 58, 58));
			b.Click += delegate
			{
				bool next = !read();
				write(next);
				b.Content = next ? onText : offText;
				b.Background = Freeze(next ? Color.FromRgb(0, 120, 212) : Color.FromRgb(58, 58, 58));
				RefreshPlanText();
				RequestPaint();
			};
			return b;
		}

		private TextBox NumBox(string text)
		{
			return new TextBox
			{
				Text = text,
				Background = Freeze(Color.FromRgb(32, 32, 32)),
				Foreground = Freeze(Color.FromRgb(255, 255, 255)),
				BorderBrush = LineBrush,
				BorderThickness = new Thickness(1),
				Padding = new Thickness(6, 3, 6, 3),
				Margin = new Thickness(2, 1, 2, 1),
				FontSize = 12,
				CaretBrush = Brushes.White,
				HorizontalContentAlignment = HorizontalAlignment.Right
			};
		}

		private void OnNum(TextBox box, Action<double> apply)
		{
			Action commit = delegate
			{
				double v;
				string raw = (box.Text ?? "").Trim().Replace(',', '.');
				if (!double.TryParse(raw, NumberStyles.Float, CultureInfo.InvariantCulture, out v)) return;
				apply(v);
				RefreshPlanText();
				RequestPaint();
			};
			box.LostFocus += delegate { commit(); };
			box.KeyDown += delegate(object sender, KeyEventArgs e) { if (e.Key == Key.Enter) commit(); };
		}

		private Grid TpEditor(string name, Func<bool> on, Action<bool> setOn, Func<double> ratio, Action<double> setRatio, Func<int> pct, Action<int> setPct)
		{
			Button tog = SwitchButton(name, name + " off", on, setOn);
			TextBox ratioBox = NumBox(ratio().ToString("0.##", CultureInfo.InvariantCulture));
			TextBox pctBox = NumBox(pct().ToString(CultureInfo.InvariantCulture));
			OnNum(ratioBox, setRatio);
			OnNum(pctBox, delegate(double v) { setPct((int)v); });
			Grid g = new Grid();
			g.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(86) });
			g.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
			g.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(54) });
			Grid.SetColumn(tog, 0);
			Grid.SetColumn(ratioBox, 1);
			Grid.SetColumn(pctBox, 2);
			g.Children.Add(tog);
			g.Children.Add(ratioBox);
			g.Children.Add(pctBox);
			return g;
		}

		private void AddTradingFunctions(StackPanel stopStack, StackPanel hoursStack, StackPanel stack)
		{
			stack.Children.Add(Caption("Riesgo: dinero o % de la cuenta. El plano redondea al entero mas cercano."));
			stack.Children.Add(SwitchButton("Riesgo %", "Riesgo $", delegate { return ModoRiesgo == Tav2RiskMode.Porcentaje; }, delegate(bool on) { ModoRiesgo = on ? Tav2RiskMode.Porcentaje : Tav2RiskMode.Dinero; }));
			TextBox dinero = NumBox(RiesgoDinero.ToString(CultureInfo.InvariantCulture));
			TextBox pct = NumBox(RiesgoPorcentaje.ToString(CultureInfo.InvariantCulture));
			OnNum(dinero, delegate(double v) { RiesgoDinero = v; });
			OnNum(pct, delegate(double v) { RiesgoPorcentaje = v; });
			stack.Children.Add(PairRowBox("Dinero $", dinero, "% cuenta", pct));
			TextBox tope = NumBox(MaxContratos.ToString(CultureInfo.InvariantCulture));
			OnNum(tope, delegate(double v) { MaxContratos = (int)v; });
			stack.Children.Add(Caption("Tope de contratos (0 = sin tope, prop firm)"));
			stack.Children.Add(tope);
			stack.Children.Add(SwitchButton("Cantidad auto ON", "Cantidad auto OFF", delegate { return AutoCantidad; }, delegate(bool v) { AutoCantidad = v; if (v) qtyPinned = false; }));
			stack.Children.Add(SwitchButton("Chart Trader ON", "Chart Trader OFF", delegate { return AutoChartTrader; }, delegate(bool v) { AutoChartTrader = v; }));
			stack.Children.Add(SwitchButton("Sugerir micro ON", "Sugerir micro OFF", delegate { return SugerirMicro; }, delegate(bool v) { SugerirMicro = v; }));

			stack.Children.Add(Caption("Costos que se restan del riesgo (comision ida y vuelta + slippage)"));
			TextBox comision = NumBox(ComisionPorLado.ToString(CultureInfo.InvariantCulture));
			TextBox slip = NumBox(SlippageTicks.ToString(CultureInfo.InvariantCulture));
			OnNum(comision, delegate(double v) { ComisionPorLado = v; });
			OnNum(slip, delegate(double v) { SlippageTicks = (int)v; });
			stack.Children.Add(PairRowBox("Comision", comision, "Slip ticks", slip));

			hoursStack.Children.Add(Caption("Fondeo: si el trade se pasa, no calcula ni envia"));
			TextBox daily = NumBox(PerdidaMaximaDiaria.ToString(CultureInfo.InvariantCulture));
			TextBox dd = NumBox(TrailingDrawdownMax.ToString(CultureInfo.InvariantCulture));
			OnNum(daily, delegate(double v) { PerdidaMaximaDiaria = v; });
			OnNum(dd, delegate(double v) { TrailingDrawdownMax = v; });
			hoursStack.Children.Add(PairRowBox("Perdida dia", daily, "Drawdown", dd));

			stack.Children.Add(Caption("Hasta 5 objetivos: ratio R y % de contratos"));
			stack.Children.Add(TpEditor("TP1", delegate { return Tp1On; }, delegate(bool v) { Tp1On = v; }, delegate { return Tp1R; }, delegate(double v) { Tp1R = v; }, delegate { return Tp1Pct; }, delegate(int v) { Tp1Pct = v; }));
			stack.Children.Add(TpEditor("TP2", delegate { return Tp2On; }, delegate(bool v) { Tp2On = v; }, delegate { return Tp2R; }, delegate(double v) { Tp2R = v; }, delegate { return Tp2Pct; }, delegate(int v) { Tp2Pct = v; }));
			stack.Children.Add(TpEditor("TP3", delegate { return Tp3On; }, delegate(bool v) { Tp3On = v; }, delegate { return Tp3R; }, delegate(double v) { Tp3R = v; }, delegate { return Tp3Pct; }, delegate(int v) { Tp3Pct = v; }));
			stack.Children.Add(TpEditor("TP4", delegate { return Tp4On; }, delegate(bool v) { Tp4On = v; }, delegate { return Tp4R; }, delegate(double v) { Tp4R = v; }, delegate { return Tp4Pct; }, delegate(int v) { Tp4Pct = v; }));
			stack.Children.Add(TpEditor("TP5", delegate { return Tp5On; }, delegate(bool v) { Tp5On = v; }, delegate { return Tp5R; }, delegate(double v) { Tp5R = v; }, delegate { return Tp5Pct; }, delegate(int v) { Tp5Pct = v; }));

			stopStack.Children.Add(Caption("Despues de entrar: break even y trailing. El stop real se mueve."));
			stopStack.Children.Add(SwitchButton("Gestion auto ON", "Gestion auto OFF", delegate { return GestionAutomatica; }, delegate(bool v) { GestionAutomatica = v; }));
			TextBox be = NumBox(BreakEvenEnR.ToString(CultureInfo.InvariantCulture));
			TextBox beTicks = NumBox(BeOffsetTicks.ToString(CultureInfo.InvariantCulture));
			OnNum(be, delegate(double v) { BreakEvenEnR = v; });
			OnNum(beTicks, delegate(double v) { BeOffsetTicks = (int)v; });
			stopStack.Children.Add(PairRowBox("BE en R", be, "BE ticks", beTicks));
			stopStack.Children.Add(SwitchButton("BE en TP1 ON", "BE en TP1 OFF", delegate { return BeEnTp1; }, delegate(bool v) { BeEnTp1 = v; }));
			TextBox trailFrom = NumBox(TrailingDesdeR.ToString(CultureInfo.InvariantCulture));
			TextBox trailDist = NumBox(DistanciaTrailingR.ToString(CultureInfo.InvariantCulture));
			OnNum(trailFrom, delegate(double v) { TrailingDesdeR = v; });
			OnNum(trailDist, delegate(double v) { DistanciaTrailingR = v; });
			stopStack.Children.Add(PairRowBox("Trail desde R", trailFrom, "Distancia R", trailDist));
			stopStack.Children.Add(SwitchButton("Trail ATR", "Trail estructura", delegate { return ModoTrailing == Tav2TrailMode.Atr; }, delegate(bool v) { ModoTrailing = v ? Tav2TrailMode.Atr : Tav2TrailMode.Estructura; }));

			stack.Children.Add(Caption("Iman del plano, alerta y lo que se lee en el grafico"));
			stack.Children.Add(SwitchButton("Iman ON", "Iman OFF", delegate { return ImanActivo; }, delegate(bool v) { ImanActivo = v; }));
			TextBox iman = NumBox(ImanTicks.ToString(CultureInfo.InvariantCulture));
			TextBox margen = NumBox(MargenTicks.ToString(CultureInfo.InvariantCulture));
			OnNum(iman, delegate(double v) { ImanTicks = Math.Max(1, (int)v); });
			OnNum(margen, delegate(double v) { MargenTicks = (int)v; });
			stack.Children.Add(PairRowBox("Iman ticks", iman, "Margen", margen));
			stack.Children.Add(SwitchButton("Alerta ON", "Alerta OFF", delegate { return AlertasActivas; }, delegate(bool v) { AlertasActivas = v; }));
			TextBox alerta = NumBox(AlertTicks.ToString(CultureInfo.InvariantCulture));
			OnNum(alerta, delegate(double v) { AlertTicks = Math.Max(1, (int)v); });
			stack.Children.Add(Caption("Alerta de proximidad (ticks)"));
			stack.Children.Add(alerta);
			stack.Children.Add(SwitchButton("Texto derecha", "Texto izquierda", delegate { return TextoALaDerecha; }, delegate(bool v) { TextoALaDerecha = v; }));
			stack.Children.Add(SwitchButton("Sombra ON", "Sombra OFF", delegate { return SombraActiva; }, delegate(bool v) { SombraActiva = v; }));
			stack.Children.Add(PairRow(
				SwitchButton("Contratos", "Contratos off", delegate { return VerContratos; }, delegate(bool v) { VerContratos = v; }),
				SwitchButton("Dinero", "Dinero off", delegate { return VerDineroTotal; }, delegate(bool v) { VerDineroTotal = v; })));
			stack.Children.Add(PairRow(
				SwitchButton("Ticks T", "Ticks off", delegate { return VerTicks; }, delegate(bool v) { VerTicks = v; }),
				SwitchButton("Precios", "Precios off", delegate { return VerPrecios; }, delegate(bool v) { VerPrecios = v; })));
			stack.Children.Add(PairRow(
				SwitchButton("Ratios", "Ratios off", delegate { return VerRatios; }, delegate(bool v) { VerRatios = v; }),
				SwitchButton("Etiquetas", "Etiquetas off", delegate { return VerEtiquetas; }, delegate(bool v) { VerEtiquetas = v; })));
			Button atm = DarkButton("Guardar ATM del plano", Color.FromRgb(0, 120, 212));
			atm.Click += delegate { WriteAtm(); SetStatus("Plantilla ATM escrita en Documentos\\NinjaTrader 8\\templates\\AtmStrategy. La orden la manda este panel, no el ATM."); };
			stack.Children.Add(atm);
		}

		private Grid PairRowBox(string leftCaption, TextBox left, string rightCaption, TextBox right)
		{
			Grid g = new Grid();
			g.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
			g.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
			StackPanel a = new StackPanel();
			a.Children.Add(Caption(leftCaption));
			a.Children.Add(left);
			StackPanel b = new StackPanel();
			b.Children.Add(Caption(rightCaption));
			b.Children.Add(right);
			Grid.SetColumn(a, 0);
			Grid.SetColumn(b, 1);
			g.Children.Add(a);
			g.Children.Add(b);
			return g;
		}

		private static Border ReadOnlyCell(string text)
		{
			return new Border
			{
				Background = Freeze(Color.FromRgb(32, 32, 32)),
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

		private static SolidColorBrush Freeze(Color color)
		{
			SolidColorBrush brush = new SolidColorBrush(color);
			if (brush.CanFreeze) brush.Freeze();
			return brush;
		}

		// Superficie de aplicacion de WPF-UI (https://github.com/lepoco/wpfui, MIT): #202020.
		// NinjaTrader 8 no puede referenciar esa libreria (.NET 8), asi que el panel pinta los mismos tonos.
		private static Brush MistBackground()
		{
			return Freeze(Color.FromRgb(32, 32, 32));
		}

		// El AddOn de ejemplo (https://github.com/HalfTick/NinjaTraderAddOnProject, MIT, Samuel Caldas)
		// toma BorderThinBrush del skin. Si NinjaTrader no lo tiene cargado, queda el borde Fluent.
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

		private static Brush HexBrush(string hex, byte r, byte g, byte b)
		{
			byte rr = r, gg = g, bb = b;
			if (!string.IsNullOrEmpty(hex))
			{
				string h = hex.Trim();
				if (h.StartsWith("#")) h = h.Substring(1);
				int v;
				if (h.Length == 6 && int.TryParse(h, NumberStyles.HexNumber, CultureInfo.InvariantCulture, out v))
				{
					rr = (byte)((v >> 16) & 255);
					gg = (byte)((v >> 8) & 255);
					bb = (byte)(v & 255);
				}
			}
			return Freeze(Color.FromRgb(rr, gg, bb));
		}

		private static string BrushHex(Brush brush, string fallback)
		{
			SolidColorBrush solid = brush as SolidColorBrush;
			if (solid == null) return fallback;
			return solid.Color.R.ToString("X2") + solid.Color.G.ToString("X2") + solid.Color.B.ToString("X2");
		}
		#endregion

		#region Barra 4 - Botones de ordenes
		private void OnOrderClick(string key)
		{
			try
			{
				if (!authorized) { SetStatus("Primero pulsa Autorizar."); return; }
				bool drawing = UsarDibujo && drawingReady && key != "Rev" && key != "Close";
				useDrawing = drawing;
				drawingLimitAtEntry = false;
				switch (key)
				{
					case "BuyMkt": Propose(OrderAction.Buy, OrderType.Market, 0); break;
					case "SellMkt": Propose(OrderAction.Sell, OrderType.Market, 0); break;
					case "BuyAsk": Propose(OrderAction.Buy, OrderType.Limit, Ask()); break;
					case "SellAsk": Propose(OrderAction.Sell, OrderType.Limit, Ask()); break;
					case "BuyBid": Propose(OrderAction.Buy, OrderType.Limit, Bid()); break;
					case "SellBid": Propose(OrderAction.Sell, OrderType.Limit, Bid()); break;
					case "BuyLmt": drawingLimitAtEntry = true; Propose(OrderAction.Buy, OrderType.Limit, drawingReady ? entryPrice : Ask()); break;
					case "SellLmt": drawingLimitAtEntry = true; Propose(OrderAction.Sell, OrderType.Limit, drawingReady ? entryPrice : Bid()); break;
					case "Rev": ProposeReverse(); break;
					case "Close": ProposeClose(); break;
				}
			}
			catch (Exception ex)
			{
				SetStatus("Error: " + ex.Message);
			}
			finally
			{
				useDrawing = false;
				drawingLimitAtEntry = false;
			}
		}

		private void LaunchDrawing(bool buy, bool market)
		{
			if (!authorized) { SetStatus("Primero pulsa Autorizar."); lastMoveText = "Sin autorizacion: no envio la orden ni el stop."; RefreshStopStory(); return; }
			if (!drawingReady) { SetStatus("El plano aun no tiene precios."); return; }
			bool longPlan = stopPrice < entryPrice;
			if (buy != longPlan)
			{
				string msg = longPlan ? "El stop esta DEBAJO de la entrada: es un largo. Usa Buy." : "El stop esta ENCIMA de la entrada: es un corto. Usa Sell.";
				SetStatus(msg);
				lastMoveText = msg;
				RefreshStopStory();
				return;
			}
			try
			{
				useDrawing = true;
				drawingLimitAtEntry = !market;
				Propose(buy ? OrderAction.Buy : OrderAction.Sell, market ? OrderType.Market : OrderType.Limit, market ? 0 : entryPrice);
			}
			finally
			{
				useDrawing = false;
				drawingLimitAtEntry = false;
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
			if (!authorized) { SetStatus("Primero pulsa Autorizar."); return; }
			if (account == null) { SetStatus("No hay cuenta seleccionada."); return; }
			if (State != State.Realtime) { SetStatus("El grafico aun no esta en tiempo real."); return; }
			bool fromDrawing = useDrawing;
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
			double stopPts = 0;
			double targetPts = 0;
			double[] ratios = null;
			int[] weights = null;
			bool useStops = fromDrawing || strategyIndex > 0;
			if (fromDrawing)
			{
				stopPts = Math.Abs(entryPrice - stopPrice);
				if (stopPts <= 0) { SetStatus("Separa el stop de la entrada arrastrando la linea roja."); return; }
				CollectTargets(out ratios, out weights);
				targetPts = stopPts * ratios[0];
			}
			else if (useStops)
			{
				if (atrPts <= 0) { SetStatus("El ATR aun no esta listo. Espera unas velas o usa el plano."); return; }
				stopPts = RoundPts(atrPts * MultiplicadorStop);
				targetPts = RoundPts(stopPts * RiesgoBeneficio);
				ratios = new double[] { RiesgoBeneficio };
				weights = new int[] { 100 };
			}
			double tick = MinTick();
			if (tick <= 0) { SetStatus("Este instrumento no tiene tick. No envio la orden."); return; }
			if (useStops)
			{
				double stopAt = refPrice - sign * stopPts;
				bool valid = sign > 0 ? stopAt <= refPrice - tick : stopAt >= refPrice + tick;
				if (!valid)
				{
					SetStatus("El stop quedaria del lado equivocado del precio. Alejalo y vuelve a intentar.");
					lastMoveText = "No envie la orden: el stop en " + Px(stopAt) + " no protege una " + (buy ? "compra" : "venta") + " a " + Px(refPrice) + ".";
					RefreshStopStory();
					return;
				}
			}
			int orderQty = qty;
			SizeQuote quote = null;
			if (useStops)
			{
				quote = ComputeSize(stopPts);
				if (quote.Block != "")
				{
					SetStatus(quote.Block);
					lastMoveText = quote.Block;
					RefreshStopStory();
					return;
				}
				if (fromDrawing && AutoCantidad && !qtyPinned && quote.Contracts >= 1) orderQty = quote.Contracts;
				if (orderQty < 1)
				{
					string micro = quote.MicroContracts > 0 ? " En " + quote.MicroRoot + " serian " + quote.MicroContracts + " (cambia el grafico al micro; no envio el mini en 0)." : "";
					SetStatus("El riesgo no alcanza para 1 contrato." + micro);
					lastMoveText = "Sin envio: 0 contratos." + micro;
					RefreshStopStory();
					return;
				}
			}
			List<string> warnings = Warnings(atrPts);
			double riskUsd = useStops && quote != null ? quote.RiskPer * orderQty : 0;
			StringBuilder sb = new StringBuilder();
			sb.AppendLine((buy ? "COMPRAR " : "VENDER ") + orderQty + " " + Instrument.FullName);
			sb.AppendLine("Tipo: " + (type == OrderType.Market ? "Market (~" + Px(refPrice) + ")" : "Limit @ " + Px(refPrice)) + "   TIF: " + tifNames[tifIndex]);
			sb.AppendLine("Cuenta: " + account.Name);
			if (useStops)
			{
				double stopAt = refPrice - sign * stopPts;
				sb.AppendLine("STOP REAL: " + Px(stopAt) + " (" + stopPts.ToString("0.##", CultureInfo.InvariantCulture) + " pts)");
				sb.AppendLine("En el grafico veras una linea roja en ese precio y un texto: inicial, break even o trailing.");
				for (int i = 0; i < ratios.Length; i++)
				{
					if (weights[i] <= 0) continue;
					double tp = refPrice + sign * stopPts * ratios[i];
					sb.AppendLine("TP" + (i + 1) + " (" + weights[i] + "%): " + Px(tp) + "  R" + (i + 1));
				}
				sb.AppendLine("Riesgo aprox. (con comision y slippage): $" + riskUsd.ToString("0.00", CultureInfo.InvariantCulture));
				if (fromDrawing ? GestionAutomatica : strategyIndex == 2)
					sb.AppendLine("Gestion: break even a " + BreakEvenEnR.ToString("0.##", CultureInfo.InvariantCulture) + "R, trailing desde " + TrailingDesdeR.ToString("0.##", CultureInfo.InvariantCulture) + "R. El recuadro dira cada movimiento.");
			}
			else
			{
				sb.AppendLine("SIN stop ni objetivo: la posicion quedara desprotegida y el grafico lo dira.");
			}
			if (quote != null && quote.MicroContracts > 0 && quote.Contracts < 1)
				sb.AppendLine("Aviso micro: " + quote.MicroRoot + " ~ " + quote.MicroContracts + " contratos.");
			if (ActivarCopytrading)
			{
				List<Account> followers = FollowerAccounts();
				sb.AppendLine(followers.Count == 0
					? "Copytrading activo, pero no hay cuentas seguidoras validas."
					: "Copytrading: la misma operacion y el stop se copian a " + string.Join(", ", followers.ConvertAll(a => a.Name)) + ".");
			}
			foreach (string w in warnings) sb.AppendLine("Aviso: " + w);
			if (ConfirmarOrdenes && !ShowDialogBox("Efectuar operacion", sb.ToString().TrimEnd(), "Confirmar", "Cancelar"))
			{
				SetStatus("Operacion cancelada. No se envio ninguna orden ni el stop.");
				return;
			}
			Order order = account.CreateOrder(Instrument, action, type, OrderEntry.Manual, CurrentTif(), orderQty, type == OrderType.Limit ? RoundTick(limitPrice) : 0, 0, "", "TAV2-ENTRY", DateTime.MaxValue, null);
			account.Submit(new[] { order });
			CopyEntry(action, type, limitPrice, orderQty, stopPts, useStops);
			if (useStops)
			{
				plan = new TradePlan
				{
					AccountName = account.Name,
					Sign = sign,
					StopPts = stopPts,
					TargetPts = targetPts,
					Ratios = ratios,
					Weights = weights,
					Manage = fromDrawing ? GestionAutomatica : strategyIndex == 2,
					AtrPts = atrPts,
					RiskUsd = riskUsd,
					PlannedR = ratios[ratios.Length - 1],
					Contracts = orderQty,
					RealizedAtEntry = Realized(account),
					Phase = "inicial"
				};
				lastMoveText = "Orden enviada. El stop se coloca al fill en " + Px(refPrice - sign * stopPts) + " y la linea roja aparece en ese precio.";
			}
			else plan = null;
			qty = orderQty;
			if (qtyText != null) qtyText.Text = qty.ToString(CultureInfo.InvariantCulture);
			SetStatus("Orden enviada: " + (buy ? "Buy " : "Sell ") + orderQty + " (" + account.Name + ").");
			RefreshStopStory();
		}

		private void ProposeClose()
		{
			if (!authorized) { SetStatus("Primero pulsa Autorizar."); return; }
			Position p = PositionOf(account);
			int signed = Signed(p);
			List<Order> working = WorkingOrders(account);
			if (signed == 0 && working.Count == 0) { SetStatus("No hay posicion ni ordenes para cerrar."); return; }
			string text = "CERRAR TODO en " + account.Name + " (" + Instrument.FullName + ")\n"
				+ (signed == 0 ? "Sin posicion abierta." : "Posicion: " + signed + " contratos.") + "\nOrdenes en espera a cancelar: " + working.Count
				+ "\nLa linea del stop desaparece al cerrar.";
			if (ConfirmarOrdenes && !ShowDialogBox("Efectuar operacion", text, "Confirmar", "Cancelar")) { SetStatus("Cierre cancelado por el usuario."); return; }
			if (working.Count > 0) account.Cancel(working.ToArray());
			if (signed != 0) account.Flatten(new List<Instrument> { Instrument });
			CopyFlatten();
			plan = null;
			lastMoveText = "Cierre enviado. Si habia stop, queda cancelado.";
			SetStatus("Cierre enviado.");
			RefreshStopStory();
		}

		private void ProposeReverse()
		{
			if (!authorized) { SetStatus("Primero pulsa Autorizar."); return; }
			Position p = PositionOf(account);
			int signed = Signed(p);
			if (signed == 0) { SetStatus("No hay posicion que revertir."); return; }
			OrderAction action = signed > 0 ? OrderAction.Sell : OrderAction.Buy;
			int total = Math.Abs(signed) * 2;
			string text = "REVERTIR posicion en " + account.Name + " (" + Instrument.FullName + ")\n"
				+ "Hoy: " + (signed > 0 ? "Largo " : "Corto ") + Math.Abs(signed) + "\nOrden: " + action + " " + total + " a mercado.\n"
				+ "El stop anterior se cancela. La reversa NO crea un stop nuevo: queda desprotegida hasta que armes otro plano.";
			if (ConfirmarOrdenes && !ShowDialogBox("Efectuar operacion", text, "Confirmar", "Cancelar")) { SetStatus("Reversa cancelada por el usuario."); return; }
			List<Order> working = WorkingOrders(account);
			if (working.Count > 0) account.Cancel(working.ToArray());
			Order order = account.CreateOrder(Instrument, action, OrderType.Market, OrderEntry.Manual, TimeInForce.Day, total, 0, 0, "", "TAV2-REV", DateTime.MaxValue, null);
			account.Submit(new[] { order });
			plan = null;
			lastMoveText = "Reversa enviada SIN stop nuevo. El recuadro lo marca hasta que armes otra operacion.";
			SetStatus("Reversa enviada.");
			RefreshStopStory();
		}

		private List<Order> WorkingOrders(Account acc)
		{
			List<Order> list = new List<Order>();
			if (acc == null) return list;
			foreach (Order o in acc.Orders)
			{
				if (o.Instrument == null || !string.Equals(o.Instrument.FullName, Instrument.FullName, StringComparison.OrdinalIgnoreCase)) continue;
				if (IsLive(o)) list.Add(o);
			}
			return list;
		}

		private static bool IsLive(Order o)
		{
			if (o == null) return false;
			return o.OrderState == OrderState.Working || o.OrderState == OrderState.Accepted || o.OrderState == OrderState.PartFilled
				|| o.OrderState == OrderState.Submitted || o.OrderState == OrderState.ChangePending || o.OrderState == OrderState.ChangeSubmitted;
		}

		private void OnAccountPicked()
		{
			if (accountPickGuard || accountPicker == null) return;
			Account next = accountPicker.SelectedAccount;
			if (next == null || next == account) return;
			if (Signed(PositionOf(account)) != 0 || WorkingOrders(account).Count > 0)
			{
				SetStatus("Cierra la posicion y las ordenes antes de cambiar de cuenta.");
				accountPickGuard = true;
				try { if (account != null) accountPicker.DesiredAccount = account.Name; }
				finally { accountPickGuard = false; }
				return;
			}
			account = next;
			HookAccount(account);
			plan = null;
		}

		private Account PickAccount()
		{
			foreach (Account a in Account.All)
				if (string.Equals(a.Name, "Sim101", StringComparison.OrdinalIgnoreCase)) return a;
			foreach (Account a in Account.All) return a;
			return null;
		}

		private void HookAccount(Account next)
		{
			if (hookedAccount == next) return;
			if (hookedAccount != null)
			{
				try { hookedAccount.OrderUpdate -= OnOrderUpdate; } catch (Exception) { }
				try { hookedAccount.PositionUpdate -= OnPositionUpdate; } catch (Exception) { }
			}
			hookedAccount = next;
			if (hookedAccount != null)
			{
				try { hookedAccount.OrderUpdate += OnOrderUpdate; } catch (Exception) { }
				try { hookedAccount.PositionUpdate += OnPositionUpdate; } catch (Exception) { }
			}
		}

		private void OnPositionUpdate(object sender, PositionEventArgs e)
		{
			try
			{
				if (ChartControl != null)
					ChartControl.Dispatcher.InvokeAsync(new Action(RefreshStopStory));
			}
			catch (Exception) { }
		}

		private void OnOrderUpdate(object sender, OrderEventArgs e)
		{
			try
			{
				if (e == null || e.Order == null || e.Order.Name == null || e.Order.Name.IndexOf("TAV2-", StringComparison.Ordinal) != 0) return;
				if (e.Order.Instrument == null || !string.Equals(e.Order.Instrument.FullName, Instrument.FullName, StringComparison.OrdinalIgnoreCase)) return;
				if (e.OrderState == OrderState.Rejected)
				{
					string detail = !string.IsNullOrEmpty(e.Comment) ? e.Comment : e.Error.ToString();
					lastMoveText = "NT8 rechazo " + e.Order.Name + ": " + detail;
				}
				else if (e.Order.Name.IndexOf("TAV2-STOP", StringComparison.Ordinal) == 0 && (e.OrderState == OrderState.Working || e.OrderState == OrderState.Accepted))
				{
					lastMoveText = "Stop aceptado en " + Px(e.Order.StopPrice) + ". Si el precio lo toca, cierra esa parte de la posicion.";
				}
				RequestPaint();
				if (ChartControl != null)
					ChartControl.Dispatcher.InvokeAsync(new Action(RefreshStopStory));
			}
			catch (Exception) { }
		}

		private List<Account> FollowerAccounts()
		{
			List<Account> list = new List<Account>();
			if (!ActivarCopytrading) return list;
			string raw = CuentasSeguidoras ?? "";
			string[] parts = raw.Replace(';', ',').Replace('\n', ',').Split(',');
			foreach (string part in parts)
			{
				string token = part.Trim();
				if (token.Length == 0) continue;
				int cut = token.LastIndexOf(':');
				string name = cut > 0 ? token.Substring(0, cut).Trim() : token;
				if (name.Length == 0) continue;
				if (account != null && string.Equals(account.Name, name, StringComparison.OrdinalIgnoreCase)) continue;
				foreach (Account candidate in Account.All)
				{
					if (!string.Equals(candidate.Name, name, StringComparison.OrdinalIgnoreCase)) continue;
					bool seen = false;
					foreach (Account have in list)
						if (string.Equals(have.Name, candidate.Name, StringComparison.OrdinalIgnoreCase)) seen = true;
					if (!seen) list.Add(candidate);
				}
			}
			return list;
		}

		private int ManualCopyQty(string accountName)
		{
			string raw = CuentasSeguidoras ?? "";
			string[] parts = raw.Replace(';', ',').Replace('\n', ',').Split(',');
			foreach (string part in parts)
			{
				string token = part.Trim();
				int cut = token.LastIndexOf(':');
				if (cut < 1) continue;
				string name = token.Substring(0, cut).Trim();
				int qty;
				if (string.Equals(name, accountName, StringComparison.OrdinalIgnoreCase) && int.TryParse(token.Substring(cut + 1).Trim(), NumberStyles.Integer, CultureInfo.InvariantCulture, out qty))
					return qty;
			}
			return 0;
		}

		private int FollowerQty(Account follower, int masterQty, double stopPts)
		{
			int raw = masterQty;
			if (TamanoCopia == Tav2CopySize.AsignacionManual)
			{
				raw = ManualCopyQty(follower.Name);
				if (raw < 1) return 0;
			}
			else if (TamanoCopia == Tav2CopySize.RiesgoPropio && stopPts > 0)
			{
				double pv = PointValue();
				double equity = EquityOf(follower);
				double budget = ModoRiesgo == Tav2RiskMode.Porcentaje ? equity * (RiesgoPorcentaje / 100.0) : RiesgoDinero;
				double riskPer = stopPts * pv + FeePerContract(pv);
				raw = riskPer > 0 ? NearestInt(budget / riskPer) : 0;
			}
			if (TopeCopia > 0 && raw > TopeCopia) raw = TopeCopia;
			if (raw > 500) raw = 500;
			return raw < 1 ? 0 : raw;
		}

		private void CopyEntry(OrderAction action, OrderType type, double limitPrice, int masterQty, double stopPts, bool useStops)
		{
			if (!ActivarCopytrading) return;
			foreach (Account follower in FollowerAccounts())
			{
				int qtyCopy = FollowerQty(follower, masterQty, stopPts);
				if (qtyCopy < 1)
				{
					lastMoveText = (lastMoveText ?? "") + " " + follower.Name + " sin cantidad de copia.";
					continue;
				}
				if (Signed(PositionOn(follower)) != 0)
				{
					lastMoveText = (lastMoveText ?? "") + " " + follower.Name + " ya tiene posicion: no la pisa.";
					continue;
				}
				try
				{
					Order order = follower.CreateOrder(Instrument, action, type, OrderEntry.Manual, CurrentTif(), qtyCopy, type == OrderType.Limit ? RoundTick(limitPrice) : 0, 0, "", "TAV2-COPY", DateTime.MaxValue, null);
					follower.Submit(new[] { order });
					copiedAccounts.Add(follower.Name);
					if (useStops) lastMoveText = (lastMoveText ?? "") + " Copia enviada a " + follower.Name + " (" + qtyCopy + "). El stop se coloca al fill.";
				}
				catch (Exception ex)
				{
					lastMoveText = (lastMoveText ?? "") + " Copia a " + follower.Name + " fallo: " + ex.Message;
				}
			}
		}

		private Position PositionOn(Account acc)
		{
			if (acc == null) return null;
			foreach (Position p in acc.Positions)
			{
				if (p.Instrument == null || p.MarketPosition == MarketPosition.Flat) continue;
				if (string.Equals(p.Instrument.FullName, Instrument.FullName, StringComparison.OrdinalIgnoreCase)) return p;
			}
			return null;
		}

		private bool HasOurStop(Account acc, int signed)
		{
			if (acc == null || signed == 0) return false;
			foreach (Order o in acc.Orders)
			{
				if (o.Instrument == null || !string.Equals(o.Instrument.FullName, Instrument.FullName, StringComparison.OrdinalIgnoreCase)) continue;
				if (!IsLive(o) || o.Name == null || o.Name.IndexOf("TAV2-STOP", StringComparison.Ordinal) != 0) continue;
				return true;
			}
			return false;
		}

		private void CopyProtectIfNeeded()
		{
			if (!ActivarCopytrading || plan == null || !plan.Protected) return;
			if ((DateTime.UtcNow - lastCopyProtectUtc).TotalSeconds < 2) return;
			lastCopyProtectUtc = DateTime.UtcNow;
			foreach (Account follower in FollowerAccounts())
			{
				Position fp = PositionOn(follower);
				int signed = Signed(fp);
				if (signed == 0 || Math.Sign(signed) != plan.Sign) continue;
				if (HasOurStop(follower, signed)) continue;
				try
				{
					PlaceFollowerProtection(follower, Math.Abs(signed), fp.AveragePrice);
					copiedAccounts.Add(follower.Name);
				}
				catch (Exception ex)
				{
					lastMoveText = "Stop de " + follower.Name + " no se pudo copiar: " + ex.Message;
				}
			}
		}

		private void PlaceFollowerProtection(Account follower, int quantity, double avg)
		{
			if (follower == null || plan == null || quantity < 1) return;
			double tick = MinTick();
			if (tick <= 0) return;
			double[] ratios = plan.Ratios ?? new double[] { 1 };
			int[] weights = plan.Weights ?? new int[] { 100 };
			int[] parts = SplitContracts(quantity, weights);
			int sum = 0;
			for (int i = 0; i < parts.Length; i++) sum += parts[i];
			if (sum <= 0) { parts = new int[] { quantity }; ratios = new double[] { ratios.Length > 0 ? ratios[0] : 1 }; }
			double stopAt = StopCopia == Tav2CopyStop.Replicada && liveStopPrice > 0
				? liveStopPrice
				: RoundTick(avg - plan.Sign * plan.StopPts);
			double market = plan.Sign > 0 ? Bid() : Ask();
			bool valid = plan.Sign > 0 ? stopAt <= market - tick : stopAt >= market + tick;
			if (!valid)
			{
				lastMoveText = follower.Name + " entro, pero el stop " + Px(stopAt) + " ya no es valido. Revisa esa cuenta.";
				return;
			}
			OrderAction exit = plan.Sign > 0 ? OrderAction.Sell : OrderAction.Buy;
			List<Order> orders = new List<Order>();
			for (int i = 0; i < parts.Length; i++)
			{
				if (i >= parts.Length || parts[i] <= 0) continue;
				double ratio = i < ratios.Length && ratios[i] > 0 ? ratios[i] : 1;
				double target = RoundTick(avg + plan.Sign * plan.StopPts * ratio);
				string oco = Guid.NewGuid().ToString("N");
				orders.Add(follower.CreateOrder(Instrument, exit, OrderType.StopMarket, OrderEntry.Manual, TimeInForce.Gtc, parts[i], 0, stopAt, oco, "TAV2-STOP", DateTime.MaxValue, null));
				orders.Add(follower.CreateOrder(Instrument, exit, OrderType.Limit, OrderEntry.Manual, TimeInForce.Gtc, parts[i], target, 0, oco, "TAV2-TP" + (i + 1), DateTime.MaxValue, null));
			}
			if (orders.Count == 0) return;
			follower.Submit(orders.ToArray());
			lastMoveText = (lastMoveText ?? "") + " Stop copiado a " + follower.Name + " en " + Px(stopAt) + ".";
		}

		private void CopyShiftStops(bool longSide, double desired, string why)
		{
			if (!ActivarCopytrading || StopCopia != Tav2CopyStop.Replicada) return;
			foreach (Account follower in FollowerAccounts())
			{
				List<Order> toChange = new List<Order>();
				foreach (Order stop in follower.Orders)
				{
					if (stop.Instrument == null || !string.Equals(stop.Instrument.FullName, Instrument.FullName, StringComparison.OrdinalIgnoreCase)) continue;
					if (stop.Name == null || stop.Name.IndexOf("TAV2-STOP", StringComparison.Ordinal) != 0) continue;
					if (!CanModify(stop)) continue;
					bool improves = longSide ? desired > stop.StopPrice + MinTick() * 0.5 : desired < stop.StopPrice - MinTick() * 0.5;
					if (!improves) continue;
					stop.QuantityChanged = stop.Quantity;
					stop.StopPriceChanged = desired;
					stop.LimitPriceChanged = 0;
					toChange.Add(stop);
				}
				if (toChange.Count == 0) continue;
				try
				{
					follower.Change(toChange.ToArray());
					lastMoveText += " " + follower.Name + " tambien (" + why + ").";
				}
				catch (Exception ex)
				{
					lastMoveText += " " + follower.Name + " no movio el stop: " + ex.Message;
				}
			}
		}

		private void CopyFlatten()
		{
			if (!ActivarCopytrading) return;
			foreach (Account follower in FollowerAccounts())
			{
				try
				{
					List<Order> working = new List<Order>();
					foreach (Order o in follower.Orders)
					{
						if (o.Instrument == null || !string.Equals(o.Instrument.FullName, Instrument.FullName, StringComparison.OrdinalIgnoreCase)) continue;
						if (IsLive(o)) working.Add(o);
					}
					if (working.Count > 0) follower.Cancel(working.ToArray());
					if (Signed(PositionOn(follower)) != 0) follower.Flatten(new List<Instrument> { Instrument });
				}
				catch (Exception ex)
				{
					lastMoveText += " No pude cerrar " + follower.Name + ": " + ex.Message;
				}
			}
			copiedAccounts.Clear();
		}
		#endregion

		#region Barra 5 - Ventana de confirmacion
		private bool ShowDialogBox(string title, string body, string okText, string cancelText)
		{
			Window win = new Window
			{
				Title = title,
				Width = 460,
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
			root.Children.Add(PairRow(ok, cancel));
			win.Content = new Border
			{
				Background = MistVeil,
				CornerRadius = new CornerRadius(10),
				Margin = new Thickness(8),
				Padding = new Thickness(4),
				Child = root
			};
			win.ShowDialog();
			return result;
		}
		#endregion

		#region Barra 6 - Riesgo costos y fondeo
		private double MinTick()
		{
			try
			{
				double tick = Instrument.MasterInstrument.TickSize;
				return tick > 0 ? tick : 0;
			}
			catch (Exception) { return 0; }
		}

		private double PointValue()
		{
			try { return Instrument.MasterInstrument.PointValue; }
			catch (Exception) { return 0; }
		}

		private double RoundTick(double price)
		{
			try { return Instrument.MasterInstrument.RoundToTickSize(price); }
			catch (Exception) { return price; }
		}

		private double RoundPts(double pts)
		{
			double tick = MinTick();
			if (tick <= 0) return pts;
			return Math.Max(Math.Round(pts / tick) * tick, tick);
		}

		private string Px(double price)
		{
			return price.ToString("0.#####", CultureInfo.InvariantCulture);
		}

		private static int NearestInt(double value)
		{
			if (value <= 0 || double.IsNaN(value) || double.IsInfinity(value)) return 0;
			return (int)Math.Floor(value + 0.5);
		}

		private static int[] SplitContracts(int total, int[] weights)
		{
			int n = weights == null ? 0 : weights.Length;
			int[] result = new int[n];
			if (n == 0 || total <= 0) return result;
			int sumW = 0;
			for (int i = 0; i < n; i++) if (weights[i] > 0) sumW += weights[i];
			if (sumW <= 0) return result;
			double[] raw = new double[n];
			int assigned = 0;
			for (int i = 0; i < n; i++)
			{
				if (weights[i] <= 0) continue;
				raw[i] = total * (weights[i] / (double)sumW);
				result[i] = (int)Math.Floor(raw[i]);
				assigned += result[i];
			}
			int left = total - assigned;
			while (left > 0)
			{
				int best = -1;
				double bestRem = 0;
				for (int i = 0; i < n; i++)
				{
					if (weights[i] <= 0) continue;
					double rem = raw[i] - result[i];
					if (best < 0 || rem > bestRem) { bestRem = rem; best = i; }
				}
				if (best < 0 || bestRem <= 0)
				{
					int fallback = 0;
					for (int i = 1; i < n; i++) if (weights[i] > weights[fallback]) fallback = i;
					result[fallback] += left;
					break;
				}
				result[best]++;
				raw[best] = result[best];
				left--;
			}
			return result;
		}

		private static string SelfCheck()
		{
			if (NearestInt(0.5) != 1 || NearestInt(0.49) != 0 || NearestInt(1.5) != 2 || NearestInt(0) != 0) return "redondeo";
			int[] a = SplitContracts(10, new int[] { 50, 30, 20 });
			if (a.Length != 3 || a[0] != 5 || a[1] != 3 || a[2] != 2) return "reparto 10";
			int[] b = SplitContracts(1, new int[] { 50, 30, 20 });
			if (b[0] != 1 || b[1] != 0 || b[2] != 0) return "reparto 1";
			int[] c = SplitContracts(2, new int[] { 50, 30, 20 });
			if (c[0] != 1 || c[1] != 1 || c[2] != 0) return "reparto 2";
			return "";
		}

		private double EquityOf(Account acc)
		{
			if (acc == null) return 0;
			try { return acc.Get(AccountItem.NetLiquidation, Currency.UsDollar); }
			catch (Exception)
			{
				try { return acc.Get(AccountItem.CashValue, Currency.UsDollar); }
				catch (Exception) { return 0; }
			}
		}

		private double Hwm(string name, double equity)
		{
			if (equity <= 0 || string.IsNullOrEmpty(name)) return equity;
			double mark = equity;
			try
			{
				string path = Path.Combine(DataDir(), "hwm.ini");
				Dictionary<string, double> map = new Dictionary<string, double>(StringComparer.OrdinalIgnoreCase);
				if (File.Exists(path))
				{
					foreach (string line in File.ReadAllLines(path))
					{
						int eq = line.IndexOf('=');
						double v;
						if (eq > 0 && double.TryParse(line.Substring(eq + 1), NumberStyles.Float, CultureInfo.InvariantCulture, out v))
							map[line.Substring(0, eq)] = v;
					}
				}
				if (map.ContainsKey(name)) mark = Math.Max(map[name], equity);
				else mark = equity;
				if (!map.ContainsKey(name) || mark > map[name])
				{
					map[name] = mark;
					StringBuilder sb = new StringBuilder();
					foreach (KeyValuePair<string, double> kv in map)
						sb.AppendLine(kv.Key + "=" + kv.Value.ToString("0.00", CultureInfo.InvariantCulture));
					File.WriteAllText(path, sb.ToString(), Encoding.UTF8);
				}
			}
			catch (Exception) { mark = equity; }
			return mark;
		}

		private double RiskScale(Account acc)
		{
			if (TrailingDrawdownMax <= 0 || acc == null) return 1;
			double eq = EquityOf(acc);
			if (eq <= 0) return 1;
			double room = TrailingDrawdownMax - Math.Max(0, Hwm(acc.Name, eq) - eq);
			if (room <= 0) return 0;
			double scale = room / TrailingDrawdownMax;
			if (scale < 0) return 0;
			if (scale > 1) return 1;
			return scale;
		}

		private string MicroRoot()
		{
			string name = "";
			try { name = Instrument.MasterInstrument.Name ?? ""; } catch (Exception) { return ""; }
			for (int i = 0; i < MicroMapKeys.Length; i++)
				if (string.Equals(name, MicroMapKeys[i], StringComparison.OrdinalIgnoreCase)) return MicroMapValues[i];
			return "";
		}

		private double FeePerContract(double pointValue)
		{
			double tick = MinTick();
			return Math.Max(0, ComisionPorLado) * 2 + Math.Max(0, SlippageTicks) * (tick > 0 ? tick : 0) * Math.Max(0, pointValue);
		}

		private SizeQuote ComputeSize(double stopPts)
		{
			SizeQuote q = new SizeQuote();
			double pv = PointValue();
			if (pv <= 0 || stopPts <= 0)
			{
				q.Block = "No puedo calcular contratos: falta el valor del punto o el stop.";
				return q;
			}
			q.Scale = RiskScale(account);
			if (q.Scale <= 0)
			{
				q.Block = "Trailing drawdown agotado. No calculo ni envio otra operacion.";
				return q;
			}
			double equity = EquityOf(account);
			if (ModoRiesgo == Tav2RiskMode.Porcentaje)
			{
				if (equity <= 0) { q.Block = "Sin saldo de la cuenta para el porcentaje de riesgo."; return q; }
				q.Budget = equity * (RiesgoPorcentaje / 100.0) * q.Scale;
			}
			else q.Budget = RiesgoDinero * q.Scale;
			q.RiskPer = stopPts * pv + FeePerContract(pv);
			if (q.RiskPer <= 0) { q.Block = "El riesgo por contrato no es valido."; return q; }
			q.Contracts = NearestInt(q.Budget / q.RiskPer);
			if (MaxContratos > 0 && q.Contracts > MaxContratos) q.Contracts = MaxContratos;
			q.RiskTotal = q.Contracts * q.RiskPer;
			if (q.Contracts < 1 && SugerirMicro)
			{
				q.MicroRoot = MicroRoot();
				if (q.MicroRoot != "")
				{
					double microRisk = stopPts * (pv / 10.0) + FeePerContract(pv / 10.0);
					if (microRisk > 0) q.MicroContracts = NearestInt(q.Budget / microRisk);
					if (MaxContratos > 0 && q.MicroContracts > MaxContratos) q.MicroContracts = MaxContratos;
				}
			}
			if (PerdidaMaximaDiaria > 0 && account != null)
			{
				double realized = Realized(account);
				if (realized <= -PerdidaMaximaDiaria)
				{
					q.Block = "Perdida diaria alcanzada ($" + realized.ToString("0.00", CultureInfo.InvariantCulture) + "). No envio otra orden.";
					return q;
				}
				double remaining = PerdidaMaximaDiaria + Math.Min(0, realized);
				double riskNow = (q.Contracts >= 1 ? q.RiskTotal : q.RiskPer);
				if (riskNow > remaining + 0.009)
				{
					q.Block = "Esta operacion arriesga $" + riskNow.ToString("0.00", CultureInfo.InvariantCulture) + " y solo quedan $" + remaining.ToString("0.00", CultureInfo.InvariantCulture) + " del limite diario.";
					return q;
				}
			}
			return q;
		}

		private void CollectTargets(out double[] ratios, out int[] weights)
		{
			bool[] on = new bool[] { Tp1On, Tp2On, Tp3On, Tp4On, Tp5On };
			double[] rs = new double[] { Tp1R, Tp2R, Tp3R, Tp4R, Tp5R };
			int[] ps = new int[] { Tp1Pct, Tp2Pct, Tp3Pct, Tp4Pct, Tp5Pct };
			int active = 0;
			for (int i = 0; i < 5; i++) if (on[i] && rs[i] > 0) active++;
			if (active == 0)
			{
				ratios = new double[] { RiesgoBeneficio > 0 ? RiesgoBeneficio : 1 };
				weights = new int[] { 100 };
				return;
			}
			ratios = new double[5];
			weights = new int[5];
			int sum = 0;
			for (int i = 0; i < 5; i++)
			{
				if (!on[i] || rs[i] <= 0) continue;
				ratios[i] = rs[i];
				weights[i] = ps[i];
				sum += ps[i];
			}
			if (sum <= 0)
			{
				int each = 100 / active;
				int rest = 100 - each * active;
				for (int i = 0; i < 5; i++)
				{
					if (ratios[i] <= 0) continue;
					weights[i] = each + (rest > 0 ? 1 : 0);
					if (rest > 0) rest--;
				}
			}
		}

		private double AtrPoints()
		{
			try
			{
				if (CurrentBar < PeriodoAtr + 1) return 0;
				return ATR(PeriodoAtr)[0];
			}
			catch (Exception) { return 0; }
		}

		private List<string> Warnings(double atrPts)
		{
			List<string> list = new List<string>();
			double tick = MinTick();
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
			if (!drawingReady)
			{
				planText.Text = "Esperando precio para dibujar el plano.";
				return;
			}
			double dist = Math.Abs(entryPrice - stopPrice);
			SizeQuote q = ComputeSize(dist);
			string side = stopPrice < entryPrice ? "LARGO" : "CORTO";
			string line = side + " · stop " + Px(stopPrice) + " · " + dist.ToString("0.##", CultureInfo.InvariantCulture) + " pts";
			if (q.Block != "") line += "\n" + q.Block;
			else line += "\n" + q.Contracts + " contratos · riesgo $" + q.RiskTotal.ToString("0.00", CultureInfo.InvariantCulture);
			if (q.Scale < 0.999) line += " · riesgo al " + (q.Scale * 100).ToString("0", CultureInfo.InvariantCulture) + "% por el drawdown";
			if (q.MicroContracts > 0) line += "\n" + q.MicroRoot + " sugerido: " + q.MicroContracts + " (no cambio el grafico solo).";
			planText.Text = line;
		}

		private string DataDir()
		{
			string dir = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.MyDocuments), "NinjaTrader 8", "TraderAssistantV2");
			if (!Directory.Exists(dir)) Directory.CreateDirectory(dir);
			return dir;
		}
		#endregion

		#region Barra 7 - Stop real, break even y trailing
		private void Pulse()
		{
			try
			{
				if (!selfChecked)
				{
					selfChecked = true;
					string err = SelfCheck();
					if (err != "") SetStatus("Error interno de calculo: " + err);
				}
				EnsureDrawing();
				RefreshClock();
				RefreshPositionBox();
				if (State == State.Realtime && account != null) ManagePlan();
				CopyProtectIfNeeded();
				RefreshStopStory();
				PlaceHotbar();
				WatchAlert();
				RequestPaint();
			}
			catch (Exception ex)
			{
				SetStatus("Aviso: " + ex.Message);
			}
		}

		private void EnsureDrawing()
		{
			if (drawingReady || lastPrice <= 0) return;
			double tick = MinTick();
			if (tick <= 0) return;
			double dist = AtrPoints();
			dist = dist > 0 ? RoundPts(dist * MultiplicadorStop) : tick * 20;
			entryPrice = RoundTick(lastPrice);
			stopPrice = RoundTick(entryPrice - dist);
			if (stopPrice >= entryPrice) stopPrice = RoundTick(entryPrice - tick * 8);
			drawingReady = true;
			PublishSize(false);
		}

		private void ManagePlan()
		{
			Position p = PositionOf(account);
			int signed = Signed(p);
			if (plan == null || plan.AccountName != account.Name)
			{
				if (signed == 0) liveStopPrice = 0;
				return;
			}
			if (signed == 0)
			{
				if (plan.Protected) FinishPlan();
				return;
			}
			if (Math.Sign(signed) != plan.Sign) return;
			double avg = p.AveragePrice;
			List<Order> stops = FindStops(signed);
			if (!plan.Protected)
			{
				if (stops.Count > 0)
				{
					plan.Protected = true;
					plan.Entry = avg;
					plan.OpenedUtc = DateTime.UtcNow;
					return;
				}
				plan.Entry = avg;
				plan.OpenedUtc = DateTime.UtcNow;
				PlaceProtection(Math.Abs(signed), avg);
				return;
			}
			if (stops.Count == 0 && (DateTime.UtcNow - lastRepairUtc).TotalSeconds >= 3 && (lastMoveText == null || lastMoveText.IndexOf("NT8 rechazo", StringComparison.Ordinal) != 0 || (DateTime.UtcNow - lastRepairUtc).TotalSeconds >= 8))
			{
				RepairStop(Math.Abs(signed), avg);
				return;
			}
			if (!plan.Manage) return;
			double market = plan.Sign > 0 ? Bid() : Ask();
			if (market <= 0) return;
			double fav = (market - avg) * plan.Sign;
			double beAt = plan.StopPts * BreakEvenEnR;
			if (BeEnTp1 && plan.Ratios != null && plan.Weights != null)
			{
				for (int i = 0; i < plan.Ratios.Length && i < plan.Weights.Length; i++)
				{
					if (plan.Weights[i] > 0 && plan.Ratios[i] > 0)
					{
						beAt = Math.Min(beAt, plan.StopPts * plan.Ratios[i]);
						break;
					}
				}
			}
			double desired = 0;
			string why = "";
			if (fav >= plan.StopPts * TrailingDesdeR)
			{
				desired = TrailPrice(plan.Sign > 0, market);
				why = ModoTrailing == Tav2TrailMode.Estructura ? "trailing por estructura" : "trailing por ATR";
				plan.TrailingOn = true;
			}
			else if (!plan.BreakEvenDone && fav >= beAt)
			{
				int extra = BeOffsetTicksForCost();
				desired = avg + plan.Sign * MinTick() * extra;
				why = "break even (el precio avanzo " + fav.ToString("0.##", CultureInfo.InvariantCulture) + " pts, umbral " + beAt.ToString("0.##", CultureInfo.InvariantCulture) + ")";
			}
			if (desired == 0) return;
			MoveStops(plan.Sign > 0, desired, why);
		}

		private int BeOffsetTicksForCost()
		{
			int minTicks = Math.Max(0, BeOffsetTicks);
			double tick = MinTick();
			double pv = PointValue();
			double perTick = tick * pv;
			if (perTick <= 0) return Math.Max(1, minTicks);
			int feeTicks = (int)Math.Ceiling((Math.Max(0, ComisionPorLado) * 2) / perTick);
			return Math.Max(1, Math.Max(minTicks, feeTicks));
		}

		private double TrailPrice(bool longSide, double market)
		{
			double tick = MinTick();
			double dist = plan.StopPts * DistanciaTrailingR;
			double desired;
			if (ModoTrailing == Tav2TrailMode.Estructura && CurrentBar >= TrailBarras)
			{
				double swing = longSide ? double.MaxValue : double.MinValue;
				int n = Math.Min(TrailBarras, CurrentBar);
				for (int i = 1; i <= n; i++)
				{
					if (longSide) swing = Math.Min(swing, Low[i]);
					else swing = Math.Max(swing, High[i]);
				}
				desired = longSide ? swing - MargenTicks * tick : swing + MargenTicks * tick;
			}
			else desired = longSide ? market - dist : market + dist;
			return RoundTick(desired);
		}

		private void PlaceProtection(int quantity, double avg)
		{
			double tick = MinTick();
			if (tick <= 0 || plan == null || account == null) return;
			double[] ratios = plan.Ratios ?? new double[] { plan.TargetPts > 0 && plan.StopPts > 0 ? plan.TargetPts / plan.StopPts : 1 };
			int[] weights = plan.Weights ?? new int[] { 100 };
			int[] parts = SplitContracts(quantity, weights);
			int sum = 0;
			for (int i = 0; i < parts.Length; i++) sum += parts[i];
			if (sum <= 0)
			{
				parts = new int[] { quantity };
				ratios = new double[] { ratios.Length > 0 ? ratios[0] : 1 };
			}
			List<Order> orders = new List<Order>();
			OrderAction exit = plan.Sign > 0 ? OrderAction.Sell : OrderAction.Buy;
			double stopPriceOrder = RoundTick(avg - plan.Sign * plan.StopPts);
			double market = plan.Sign > 0 ? Bid() : Ask();
			bool valid = plan.Sign > 0 ? stopPriceOrder <= market - tick : stopPriceOrder >= market + tick;
			if (!valid)
			{
				lastMoveText = "No pude colocar el stop en " + Px(stopPriceOrder) + ": el precio ya esta en " + Px(market) + ". La posicion sigue ABIERTA sin stop.";
				plan.Protected = false;
				RefreshStopStory();
				return;
			}
			for (int i = 0; i < parts.Length; i++)
			{
				if (parts[i] <= 0) continue;
				double ratio = i < ratios.Length && ratios[i] > 0 ? ratios[i] : (ratios[0] > 0 ? ratios[0] : 1);
				double targetPrice = RoundTick(avg + plan.Sign * plan.StopPts * ratio);
				string oco = Guid.NewGuid().ToString("N");
				Order stop = account.CreateOrder(Instrument, exit, OrderType.StopMarket, OrderEntry.Manual, TimeInForce.Gtc, parts[i], 0, stopPriceOrder, oco, "TAV2-STOP", DateTime.MaxValue, null);
				Order target = account.CreateOrder(Instrument, exit, OrderType.Limit, OrderEntry.Manual, TimeInForce.Gtc, parts[i], targetPrice, 0, oco, "TAV2-TP" + (i + 1), DateTime.MaxValue, null);
				orders.Add(stop);
				orders.Add(target);
			}
			if (orders.Count == 0) return;
			try
			{
				SubmitProtection(orders);
				plan.Protected = true;
				plan.Phase = "inicial";
				liveStopPrice = stopPriceOrder;
				lastMoveText = "Stop colocado en " + Px(stopPriceOrder) + " (" + parts.Length + " tramos, " + quantity + " contratos). Linea roja = ese precio. Si lo toca, cierra.";
				WriteAtm();
			}
			catch (Exception ex)
			{
				plan.Protected = false;
				lastMoveText = "No se pudo colocar el stop: " + ex.Message;
			}
			RefreshStopStory();
		}

		private void RepairStop(int quantity, double avg)
		{
			if (plan == null || account == null) return;
			lastRepairUtc = DateTime.UtcNow;
			double desired = plan.BreakEvenDone ? RoundTick(avg + plan.Sign * MinTick() * Math.Max(1, BeOffsetTicks)) : RoundTick(avg - plan.Sign * plan.StopPts);
			double tick = MinTick();
			double market = plan.Sign > 0 ? Bid() : Ask();
			bool valid = plan.Sign > 0 ? desired <= market - tick : desired >= market + tick;
			if (!valid)
			{
				lastMoveText = "La posicion esta abierta y NO hay stop. No pude reponerlo en " + Px(desired) + " porque el precio ya paso por ahi.";
				return;
			}
			OrderAction exit = plan.Sign > 0 ? OrderAction.Sell : OrderAction.Buy;
			Order stop = account.CreateOrder(Instrument, exit, OrderType.StopMarket, OrderEntry.Manual, TimeInForce.Gtc, quantity, 0, desired, "", "TAV2-STOP", DateTime.MaxValue, null);
			try
			{
				SubmitProtection(new List<Order> { stop });
				liveStopPrice = desired;
				lastMoveText = "No habia stop trabajando. Envie otro en " + Px(desired) + ". Mira la linea roja.";
			}
			catch (Exception ex)
			{
				lastMoveText = "La posicion no tiene stop y el reenvio fallo: " + ex.Message;
			}
		}

		private void SubmitProtection(List<Order> orders)
		{
			if (account == null || orders == null || orders.Count == 0) return;
			account.Submit(orders.ToArray());
		}

		private void MoveStops(bool longSide, double desired, string why)
		{
			double tick = MinTick();
			if (tick <= 0) return;
			double market = longSide ? Bid() : Ask();
			if (market <= 0) return;
			double maxValidLong = RoundTick(market - tick);
			double minValidShort = RoundTick(market + tick);
			if (longSide && desired > maxValidLong)
			{
				double entry = plan != null ? plan.Entry : 0;
				if (why.IndexOf("break even", StringComparison.Ordinal) == 0 && entry > 0 && entry <= maxValidLong) desired = RoundTick(entry);
				else if (why.IndexOf("trailing", StringComparison.Ordinal) == 0) desired = maxValidLong;
				else
				{
					lastMoveText = "Aun no muevo el stop a " + Px(desired) + ": el precio (" + Px(market) + ") no lo permite. Sigue en su sitio.";
					return;
				}
			}
			if (!longSide && desired < minValidShort)
			{
				double entry = plan != null ? plan.Entry : 0;
				if (why.IndexOf("break even", StringComparison.Ordinal) == 0 && entry >= minValidShort) desired = RoundTick(entry);
				else if (why.IndexOf("trailing", StringComparison.Ordinal) == 0) desired = minValidShort;
				else
				{
					lastMoveText = "Aun no muevo el stop a " + Px(desired) + ": el precio (" + Px(market) + ") no lo permite. Sigue en su sitio.";
					return;
				}
			}
			desired = RoundTick(desired);
			if ((DateTime.UtcNow - lastChangeUtc).TotalMilliseconds < 400) return;
			List<Order> stops = FindStops(longSide ? 1 : -1);
			List<Order> toChange = new List<Order>();
			double previous = 0;
			bool pending = false;
			foreach (Order stop in stops)
			{
				if (!CanModify(stop)) { pending = true; continue; }
				if (previous <= 0) previous = stop.StopPrice;
				bool improves = stop.StopPrice <= 0 || (longSide ? desired > stop.StopPrice + tick * 0.5 : desired < stop.StopPrice - tick * 0.5);
				if (!improves) continue;
				stop.QuantityChanged = stop.Quantity;
				stop.StopPriceChanged = desired;
				stop.LimitPriceChanged = 0;
				toChange.Add(stop);
			}
			if (toChange.Count == 0)
			{
				if (pending) lastMoveText = "El stop se esta actualizando en NinjaTrader. Espera un instante.";
				else if (why.IndexOf("break even", StringComparison.Ordinal) == 0 && plan != null)
				{
					plan.BreakEvenDone = true;
					plan.Phase = "break even";
				}
				return;
			}
			try
			{
				account.Change(toChange.ToArray());
				lastChangeUtc = DateTime.UtcNow;
				liveStopPrice = desired;
				if (why.IndexOf("break even", StringComparison.Ordinal) == 0 && plan != null)
				{
					plan.BreakEvenDone = true;
					plan.Phase = "break even";
				}
				else if (plan != null)
				{
					plan.Phase = "trailing";
					plan.TrailingOn = true;
				}
				lastMoveText = "Stop movido de " + Px(previous) + " a " + Px(desired) + " por " + why + ". La linea del grafico sigue ese precio.";
				CopyShiftStops(longSide, desired, why);
				SetStatus(lastMoveText);
			}
			catch (Exception ex)
			{
				lastMoveText = "No se pudo mover el stop: " + ex.Message;
				SetStatus(lastMoveText);
			}
		}

		private List<Order> FindStops(int signed)
		{
			List<Order> list = new List<Order>();
			if (account == null || signed == 0) return list;
			foreach (Order o in account.Orders)
			{
				if (o.Instrument == null || !string.Equals(o.Instrument.FullName, Instrument.FullName, StringComparison.OrdinalIgnoreCase)) continue;
				if (!IsLive(o)) continue;
				if (o.OrderType != OrderType.StopMarket && o.OrderType != OrderType.StopLimit) continue;
				bool exit = signed > 0 ? (o.OrderAction == OrderAction.Sell || o.OrderAction == OrderAction.SellShort) : (o.OrderAction == OrderAction.Buy || o.OrderAction == OrderAction.BuyToCover);
				if (!exit) continue;
				if (o.Name != null && o.Name.IndexOf("TAV2-STOP", StringComparison.Ordinal) == 0) list.Add(o);
				else if (o.Name != null && o.Name.IndexOf("TAV2-", StringComparison.Ordinal) == 0) list.Add(o);
			}
			return list;
		}

		private static bool CanModify(Order order)
		{
			if (order == null) return false;
			if (order.OrderState == OrderState.PartFilled || order.OrderState == OrderState.CancelPending || order.OrderState == OrderState.CancelSubmitted
				|| order.OrderState == OrderState.ChangePending || order.OrderState == OrderState.ChangeSubmitted)
				return false;
			return order.OrderState == OrderState.Working || order.OrderState == OrderState.Accepted;
		}

		private void RefreshStopStory()
		{
			if (stopStory == null && hotStop == null) return;
			string text = BuildStopStory();
			if (stopStory != null) stopStory.Text = text;
			if (hotStop != null)
			{
				hotStop.Text = ShortStopLine();
				string phase = plan == null ? "" : plan.Phase;
				hotStop.Foreground = phase == "trailing" ? TrailLineBrush : (phase == "break even" ? BeLineBrush : Brushes.White);
			}
		}

		private string ShortStopLine()
		{
			if (liveStopPrice > 0 && plan != null)
				return "STOP REAL " + Px(liveStopPrice) + " · " + plan.Phase;
			if (drawingReady)
				return "Stop del plano " + Px(stopPrice) + (stopPrice < entryPrice ? " (largo)" : " (corto)");
			return "Stop";
		}

		private string BuildStopStory()
		{
			Position p = account == null ? null : PositionOf(account);
			int signed = Signed(p);
			StringBuilder sb = new StringBuilder();
			if (!string.IsNullOrEmpty(lastMoveText)) sb.AppendLine(lastMoveText);
			if (signed == 0)
			{
				sb.Append("Sin posicion. ");
				if (drawingReady)
				{
					double dist = Math.Abs(entryPrice - stopPrice);
					SizeQuote q = ComputeSize(dist);
					sb.Append("Plano " + (stopPrice < entryPrice ? "largo" : "corto") + ": stop en " + Px(stopPrice) + " (" + dist.ToString("0.##", CultureInfo.InvariantCulture) + " pts");
					double tick = MinTick();
					if (tick > 0) sb.Append(", " + Math.Round(dist / tick).ToString("0", CultureInfo.InvariantCulture) + " T");
					sb.Append("). ");
					if (q.Block != "") sb.Append(q.Block);
					else sb.Append(q.Contracts + " contratos, riesgo $" + q.RiskTotal.ToString("0.00", CultureInfo.InvariantCulture) + ". Al confirmar, esa linea pasa a ser el stop real.");
				}
				return sb.ToString().Trim();
			}
			List<Order> stops = FindStops(signed);
			double avg = p.AveragePrice;
			if (stops.Count == 0)
			{
				sb.Append("POSICION ABIERTA SIN STOP en " + Px(avg) + ". No hay orden stop trabajando.");
				return sb.ToString().Trim();
			}
			Order first = stops[0];
			liveStopPrice = first.StopPrice;
			double money = Math.Abs(avg - first.StopPrice) * PointValue() * Math.Abs(signed);
			sb.Append("Stop real en " + Px(first.StopPrice));
			if (stops.Count > 1) sb.Append(" (" + stops.Count + " ordenes, una por objetivo)");
			sb.Append(". ");
			string phase = plan != null ? plan.Phase : "inicial";
			if (phase == "break even") sb.Append("Estado: BREAK EVEN. El stop ya esta en la entrada (mas el ajuste de comision) y no vuelve atras. ");
			else if (phase == "trailing") sb.Append("Estado: TRAILING. El stop sigue al precio y solo se mueve a favor. ");
			else sb.Append("Estado: INICIAL. Si el precio toca " + Px(first.StopPrice) + ", cierra la posicion. ");
			if (money > 0) sb.Append("Distancia actual $" + money.ToString("0.00", CultureInfo.InvariantCulture) + ". ");
			if (plan != null && plan.Manage && !plan.BreakEvenDone)
			{
				double fav = signed > 0 ? (Bid() - avg) : (avg - Ask());
				double need = plan.StopPts * BreakEvenEnR;
				sb.Append("Break even al avanzar " + need.ToString("0.##", CultureInfo.InvariantCulture) + " pts (lleva " + fav.ToString("0.##", CultureInfo.InvariantCulture) + ").");
			}
			else if (plan != null && plan.Manage && plan.BreakEvenDone && !plan.TrailingOn)
			{
				double fav = signed > 0 ? (Bid() - avg) : (avg - Ask());
				sb.Append("Trailing empieza a " + (plan.StopPts * TrailingDesdeR).ToString("0.##", CultureInfo.InvariantCulture) + " pts (lleva " + fav.ToString("0.##", CultureInfo.InvariantCulture) + ").");
			}
			return sb.ToString().Trim();
		}

		private void RequestPaint()
		{
			try { TriggerCustomEvent(delegate { PaintChart(); }, null); }
			catch (Exception) { }
		}

		private void PaintChart()
		{
			if (State == State.Terminated) return;
			try
			{
				PaintLines();
			}
			catch (Exception ex)
			{
				paintError = ex.Message;
			}
		}

		private void PaintLines()
		{
			if (!drawingReady && liveStopPrice <= 0)
			{
				ClearDrawings();
				return;
			}
			Brush stopBrush = ColorStop ?? StopLineBrush;
			Brush entryBrush = ColorEntrada ?? EntryLineBrush;
			Brush tpBrush = ColorObjetivo ?? TpLineBrush;
			if (MostrarPlano && drawingReady)
			{
				Draw.HorizontalLine(this, "TAV2-PLAN-ENTRY", false, entryPrice, entryBrush, DashStyleHelper.Solid, 2);
				Draw.HorizontalLine(this, "TAV2-PLAN-STOP", false, stopPrice, stopBrush, DashStyleHelper.Dash, 2);
				double[] ratios;
				int[] weights;
				CollectTargets(out ratios, out weights);
				double dist = Math.Abs(entryPrice - stopPrice);
				int sign = stopPrice < entryPrice ? 1 : -1;
				double far = entryPrice;
				for (int i = 0; i < 5; i++)
				{
					string tag = "TAV2-PLAN-TP" + (i + 1);
					if (i >= ratios.Length || weights[i] <= 0 || ratios[i] <= 0)
					{
						RemoveDrawObject(tag);
						RemoveDrawObject(tag + "-TXT");
						continue;
					}
					double tp = RoundTick(entryPrice + sign * dist * ratios[i]);
					far = tp;
					Draw.HorizontalLine(this, tag, false, tp, tpBrush, DashStyleHelper.Dot, 1);
					Draw.Text(this, tag + "-TXT", LabelFor(i, tp, dist, false), 0, tp, tpBrush);
				}
				Draw.Text(this, "TAV2-PLAN-ENTRY-TXT", LabelEntry(), 0, entryPrice, entryBrush);
				Draw.Text(this, "TAV2-PLAN-STOP-TXT", LabelStop(dist), 0, stopPrice, stopBrush);
				if (SombraActiva)
				{
					int shade = OpacidadSombra < 5 ? 5 : (OpacidadSombra > 80 ? 80 : OpacidadSombra);
					try
					{
						Draw.Rectangle(this, "TAV2-SHADE-STOP", false, 15, entryPrice, 0, stopPrice, stopBrush, stopBrush, shade);
						Draw.Rectangle(this, "TAV2-SHADE-TP", false, 15, entryPrice, 0, far, tpBrush, tpBrush, shade);
					}
					catch (Exception) { }
				}
				else
				{
					RemoveDrawObject("TAV2-SHADE-STOP");
					RemoveDrawObject("TAV2-SHADE-TP");
				}
			}
			Position p = account == null ? null : PositionOf(account);
			int signed = Signed(p);
			List<Order> stops = signed == 0 ? new List<Order>() : FindStops(signed);
			if (stops.Count == 0)
			{
				RemoveDrawObject("TAV2-LIVE-STOP");
				RemoveDrawObject("TAV2-LIVE-STOP-TXT");
				RemoveDrawObject("TAV2-BE-AT");
				RemoveDrawObject("TAV2-TRAIL-AT");
				if (signed != 0)
					Draw.Text(this, "TAV2-LIVE-STOP-TXT", "SIN STOP REAL", 0, p.AveragePrice, stopBrush);
				return;
			}
			double shown = stops[0].StopPrice;
			liveStopPrice = shown;
			Brush phaseBrush = plan != null && plan.Phase == "trailing" ? TrailLineBrush : (plan != null && plan.Phase == "break even" ? BeLineBrush : stopBrush);
			Draw.HorizontalLine(this, "TAV2-LIVE-STOP", false, shown, phaseBrush, DashStyleHelper.Solid, 3);
			string phase = plan == null ? "inicial" : plan.Phase;
			Draw.Text(this, "TAV2-LIVE-STOP-TXT", "STOP REAL " + Px(shown) + " · " + phase, 0, shown, phaseBrush);
			if (plan != null && plan.Manage && p != null)
			{
				double avg = p.AveragePrice;
				if (!plan.BreakEvenDone)
				{
					double bePrice = plan.Sign > 0 ? avg + plan.StopPts * BreakEvenEnR : avg - plan.StopPts * BreakEvenEnR;
					Draw.HorizontalLine(this, "TAV2-BE-AT", false, bePrice, BeLineBrush, DashStyleHelper.Dash, 1);
				}
				else RemoveDrawObject("TAV2-BE-AT");
				if (!plan.TrailingOn)
				{
					double tr = plan.Sign > 0 ? avg + plan.StopPts * TrailingDesdeR : avg - plan.StopPts * TrailingDesdeR;
					Draw.HorizontalLine(this, "TAV2-TRAIL-AT", false, tr, TrailLineBrush, DashStyleHelper.Dot, 1);
				}
				else RemoveDrawObject("TAV2-TRAIL-AT");
			}
		}

		private string LabelEntry()
		{
			StringBuilder sb = new StringBuilder();
			if (VerEtiquetas) sb.Append("Entrada ");
			if (VerPrecios) sb.Append(Px(entryPrice) + " ");
			SizeQuote q = ComputeSize(Math.Abs(entryPrice - stopPrice));
			if (VerContratos) sb.Append(q.Contracts + " cts ");
			if (VerPorcentaje) sb.Append(RiesgoPorcentaje.ToString("0.##", CultureInfo.InvariantCulture) + "% ");
			return sb.ToString().Trim();
		}

		private string LabelStop(double dist)
		{
			StringBuilder sb = new StringBuilder();
			if (VerEtiquetas) sb.Append("Stop Loss ");
			if (VerPrecios) sb.Append(Px(stopPrice) + " ");
			if (VerPuntos) sb.Append(dist.ToString("0.##", CultureInfo.InvariantCulture) + " pts ");
			double tick = MinTick();
			if (VerTicks && tick > 0) sb.Append(Math.Round(dist / tick).ToString("0", CultureInfo.InvariantCulture) + " T ");
			SizeQuote q = ComputeSize(dist);
			if (VerDineroContrato && q.Contracts > 0) sb.Append("$" + q.RiskPer.ToString("0.00", CultureInfo.InvariantCulture) + "/ct ");
			if (VerDineroTotal) sb.Append("$" + q.RiskTotal.ToString("0.00", CultureInfo.InvariantCulture) + " ");
			if (VerRatios) sb.Append("-1R");
			return sb.ToString().Trim();
		}

		private string LabelFor(int index, double price, double dist, bool isStop)
		{
			StringBuilder sb = new StringBuilder();
			if (VerEtiquetas) sb.Append("TP" + (index + 1) + " ");
			if (VerPrecios) sb.Append(Px(price) + " ");
			double pts = Math.Abs(price - entryPrice);
			if (VerPuntos) sb.Append(pts.ToString("0.##", CultureInfo.InvariantCulture) + " pts ");
			double tick = MinTick();
			if (VerTicks && tick > 0) sb.Append(Math.Round(pts / tick).ToString("0", CultureInfo.InvariantCulture) + " T ");
			double pv = PointValue();
			SizeQuote q = ComputeSize(dist);
			int[] weights;
			double[] ratios;
			CollectTargets(out ratios, out weights);
			int[] parts = SplitContracts(q.Contracts, weights);
			int part = index < parts.Length ? parts[index] : 0;
			double gain = pts * pv * (part > 0 ? part : 1) - FeePerContract(pv) * (part > 0 ? part : 1);
			if (VerDineroTotal) sb.Append("+$" + gain.ToString("0.00", CultureInfo.InvariantCulture) + " ");
			if (VerRatios) sb.Append("R" + (index + 1));
			if (isStop) sb.Append("");
			return sb.ToString().Trim();
		}

		private void ClearDrawings()
		{
			string[] tags = new string[] {
				"TAV2-PLAN-ENTRY", "TAV2-PLAN-STOP", "TAV2-PLAN-ENTRY-TXT", "TAV2-PLAN-STOP-TXT",
				"TAV2-PLAN-TP1", "TAV2-PLAN-TP2", "TAV2-PLAN-TP3", "TAV2-PLAN-TP4", "TAV2-PLAN-TP5",
				"TAV2-PLAN-TP1-TXT", "TAV2-PLAN-TP2-TXT", "TAV2-PLAN-TP3-TXT", "TAV2-PLAN-TP4-TXT", "TAV2-PLAN-TP5-TXT",
				"TAV2-SHADE-STOP", "TAV2-SHADE-TP", "TAV2-LIVE-STOP", "TAV2-LIVE-STOP-TXT", "TAV2-BE-AT", "TAV2-TRAIL-AT"
			};
			foreach (string tag in tags)
			{
				try { RemoveDrawObject(tag); } catch (Exception) { }
			}
		}

		private string AtmPath()
		{
			string dir = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.MyDocuments), "NinjaTrader 8", "templates", "AtmStrategy");
			Directory.CreateDirectory(dir);
			return Path.Combine(dir, "TraderAssistantV2.xml");
		}

		private void EnsureAtmFile()
		{
			try
			{
				string path = AtmPath();
				if (File.Exists(path))
				{
					string raw = File.ReadAllText(path);
					if (raw.Contains("<NinjaTrader>") && raw.Contains("<Brackets>") && raw.Contains("<Target>")) return;
				}
				WriteAtmFile(1, 20, new int[] { 1 }, new int[] { 40 });
			}
			catch (Exception) { }
		}

		private void WriteAtm()
		{
			try
			{
				if (plan == null || MinTick() <= 0)
				{
					EnsureAtmFile();
					return;
				}
				double tick = MinTick();
				int stopTicks = Math.Max(1, (int)Math.Round(plan.StopPts / tick));
				int[] parts = SplitContracts(Math.Max(1, plan.Contracts), plan.Weights ?? new int[] { 100 });
				double[] ratios = plan.Ratios ?? new double[] { 1 };
				List<int> qtys = new List<int>();
				List<int> targets = new List<int>();
				for (int i = 0; i < parts.Length; i++)
				{
					if (parts[i] <= 0) continue;
					double ratio = i < ratios.Length && ratios[i] > 0 ? ratios[i] : 1;
					qtys.Add(parts[i]);
					targets.Add(Math.Max(1, (int)Math.Round(plan.StopPts * ratio / tick)));
				}
				if (qtys.Count == 0)
				{
					qtys.Add(Math.Max(1, plan.Contracts));
					targets.Add(Math.Max(1, stopTicks * 2));
				}
				WriteAtmFile(qtys.Sum(), stopTicks, qtys.ToArray(), targets.ToArray());
			}
			catch (Exception) { }
		}

		private void WriteAtmFile(int totalQty, int stopTicks, int[] qtys, int[] targets)
		{
			StringBuilder sb = new StringBuilder();
			sb.AppendLine("<?xml version=\"1.0\" encoding=\"utf-8\"?>");
			sb.AppendLine("<NinjaTrader>");
			sb.AppendLine("  <AtmStrategy xmlns:xsd=\"http://www.w3.org/2001/XMLSchema\" xmlns:xsi=\"http://www.w3.org/2001/XMLSchema-instance\">");
			sb.AppendLine("    <IsVisible>true</IsVisible>");
			sb.AppendLine("    <calculate2>OnBarClose</calculate2>");
			sb.AppendLine("    <AreLinesConfigurable>true</AreLinesConfigurable>");
			sb.AppendLine("    <ArePlotsConfigurable>true</ArePlotsConfigurable>");
			sb.AppendLine("    <BarsToLoad>0</BarsToLoad>");
			sb.AppendLine("    <Calculate>OnBarClose</Calculate>");
			sb.AppendLine("    <Displacement>0</Displacement>");
			sb.AppendLine("    <DisplayInDataBox>true</DisplayInDataBox>");
			sb.AppendLine("    <From>2099-12-01T00:00:00</From>");
			sb.AppendLine("    <IsAutoScale>true</IsAutoScale>");
			sb.AppendLine("    <Lines />");
			sb.AppendLine("    <MaximumBarsLookBack>TwoHundredFiftySix</MaximumBarsLookBack>");
			sb.AppendLine("    <Name>AtmStrategy</Name>");
			sb.AppendLine("    <Panel>0</Panel>");
			sb.AppendLine("    <Plots />");
			sb.AppendLine("    <ScaleJustification>Right</ScaleJustification>");
			sb.AppendLine("    <ShowTransparentPlotsInDataBox>false</ShowTransparentPlotsInDataBox>");
			sb.AppendLine("    <To>1800-01-01T00:00:00</To>");
			sb.AppendLine("    <IsDataSeriesRequired>false</IsDataSeriesRequired>");
			sb.AppendLine("    <IsOverlay>false</IsOverlay>");
			sb.AppendLine("    <SelectedValueSeries>0</SelectedValueSeries>");
			sb.AppendLine("    <Gtd>1800-01-01T00:00:00</Gtd>");
			sb.AppendLine("    <Template>TraderAssistantV2</Template>");
			sb.AppendLine("    <TimeInForce>Day</TimeInForce>");
			sb.AppendLine("    <BarsRequiredToTrade>0</BarsRequiredToTrade>");
			sb.AppendLine("    <Category>Atm</Category>");
			sb.AppendLine("    <ConnectionLossHandling>KeepRunning</ConnectionLossHandling>");
			sb.AppendLine("    <DaysToLoad>1</DaysToLoad>");
			sb.AppendLine("    <DefaultQuantity>" + Math.Max(1, totalQty) + "</DefaultQuantity>");
			sb.AppendLine("    <DisconnectDelaySeconds>0</DisconnectDelaySeconds>");
			sb.AppendLine("    <EntriesPerDirection>1</EntriesPerDirection>");
			sb.AppendLine("    <EntryHandling>AllEntries</EntryHandling>");
			sb.AppendLine("    <ExitOnSessionCloseSeconds>0</ExitOnSessionCloseSeconds>");
			sb.AppendLine("    <IncludeCommission>false</IncludeCommission>");
			sb.AppendLine("    <IsAggregated>false</IsAggregated>");
			sb.AppendLine("    <IsExitOnSessionCloseStrategy>false</IsExitOnSessionCloseStrategy>");
			sb.AppendLine("    <IsFillLimitOnTouch>false</IsFillLimitOnTouch>");
			sb.AppendLine("    <IsOptimizeDataSeries>false</IsOptimizeDataSeries>");
			sb.AppendLine("    <IsStableSession>false</IsStableSession>");
			sb.AppendLine("    <IsTickReplay>false</IsTickReplay>");
			sb.AppendLine("    <IsTradingHoursBreakLineVisible>false</IsTradingHoursBreakLineVisible>");
			sb.AppendLine("    <IsWaitUntilFlat>false</IsWaitUntilFlat>");
			sb.AppendLine("    <NumberRestartAttempts>0</NumberRestartAttempts>");
			sb.AppendLine("    <OptimizationPeriod>10</OptimizationPeriod>");
			sb.AppendLine("    <OrderFillResolution>High</OrderFillResolution>");
			sb.AppendLine("    <OrderFillResolutionType>Tick</OrderFillResolutionType>");
			sb.AppendLine("    <OrderFillResolutionValue>1</OrderFillResolutionValue>");
			sb.AppendLine("    <RestartsWithinMinutes>0</RestartsWithinMinutes>");
			sb.AppendLine("    <SetOrderQuantity>Strategy</SetOrderQuantity>");
			sb.AppendLine("    <Slippage>0</Slippage>");
			sb.AppendLine("    <StartBehavior>AdoptAccountPosition</StartBehavior>");
			sb.AppendLine("    <StopTargetHandling>PerEntryExecution</StopTargetHandling>");
			sb.AppendLine("    <SupportsOptimizationGraph>false</SupportsOptimizationGraph>");
			sb.AppendLine("    <TestPeriod>28</TestPeriod>");
			sb.AppendLine("    <TradingHoursSerializable />");
			sb.AppendLine("    <Brackets>");
			for (int i = 0; i < qtys.Length && i < targets.Length; i++)
			{
				sb.AppendLine("      <Bracket>");
				sb.AppendLine("        <Quantity>" + Math.Max(1, qtys[i]) + "</Quantity>");
				sb.AppendLine("        <StopLoss>" + Math.Max(1, stopTicks) + "</StopLoss>");
				sb.AppendLine("        <StopStrategy>");
				sb.AppendLine("          <AutoBreakEvenPlus>0</AutoBreakEvenPlus>");
				sb.AppendLine("          <AutoBreakEvenProfitTrigger>0</AutoBreakEvenProfitTrigger>");
				sb.AppendLine("          <AutoTrailSteps />");
				sb.AppendLine("          <IsSimStopEnabled>false</IsSimStopEnabled>");
				sb.AppendLine("          <VolumeTrigger>0</VolumeTrigger>");
				sb.AppendLine("          <Template />");
				sb.AppendLine("        </StopStrategy>");
				sb.AppendLine("        <Target>" + Math.Max(1, targets[i]) + "</Target>");
				sb.AppendLine("      </Bracket>");
			}
			sb.AppendLine("    </Brackets>");
			sb.AppendLine("    <CalculationMode>Ticks</CalculationMode>");
			sb.AppendLine("    <ChaseLimit>0</ChaseLimit>");
			sb.AppendLine("    <EntryQuantity>" + Math.Max(1, totalQty) + "</EntryQuantity>");
			sb.AppendLine("    <InitialTickSize>0</InitialTickSize>");
			sb.AppendLine("    <IsChase>false</IsChase>");
			sb.AppendLine("    <IsChaseIfTouched>false</IsChaseIfTouched>");
			sb.AppendLine("    <IsTargetChase>false</IsTargetChase>");
			sb.AppendLine("    <ReverseAtStop>false</ReverseAtStop>");
			sb.AppendLine("    <ReverseAtTarget>false</ReverseAtTarget>");
			sb.AppendLine("    <UseMitForProfit>false</UseMitForProfit>");
			sb.AppendLine("    <UseStopLimitForStopLossOrders>false</UseStopLimitForStopLossOrders>");
			sb.AppendLine("    <OnBehalfOf />");
			sb.AppendLine("    <ReverseAtStopStrategyId>-1</ReverseAtStopStrategyId>");
			sb.AppendLine("    <ReverseAtTargetStrategyId>-1</ReverseAtTargetStrategyId>");
			sb.AppendLine("    <ShadowStrategyStrategyId>-1</ShadowStrategyStrategyId>");
			sb.AppendLine("    <ShadowTemplate />");
			sb.AppendLine("  </AtmStrategy>");
			sb.AppendLine("</NinjaTrader>");
			File.WriteAllText(AtmPath(), sb.ToString(), Encoding.UTF8);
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
				stateText.Text = (signed > 0 ? "Long " : "Short ") + Math.Abs(signed) + " @ " + Px(p.AveragePrice);
				pnlText.Text = (unreal >= 0 ? "+$ " : "-$ ") + Math.Abs(unreal).ToString("0.00", CultureInfo.InvariantCulture);
			}
			pnlText.Foreground = unreal > 0 ? new SolidColorBrush(Color.FromRgb(74, 222, 128)) : (unreal < 0 ? new SolidColorBrush(Color.FromRgb(248, 113, 113)) : Brushes.White);
		}

		private void FinishPlan()
		{
			TradePlan done = plan;
			plan = null;
			liveStopPrice = 0;
			List<Order> left = WorkingOrders(account);
			if (left.Count > 0) account.Cancel(left.ToArray());
			double pnl = Realized(account) - done.RealizedAtEntry;
			double realR = done.RiskUsd > 0 ? pnl / done.RiskUsd : 0;
			string shot = TryCapture();
			WriteJournal(done, pnl, realR, shot);
			lastMoveText = "Operacion cerrada. P&L $" + pnl.ToString("0.00", CultureInfo.InvariantCulture) + " · R real " + realR.ToString("0.00", CultureInfo.InvariantCulture) + " (planeado " + done.PlannedR.ToString("0.00", CultureInfo.InvariantCulture) + "). La linea del stop se quita.";
			RefreshCoach();
			SetStatus(lastMoveText);
		}
		#endregion

		#region Barra 8 - Plano, reloj y alertas
		private void HookMouse()
		{
			if (mouseHooked || ChartControl == null) return;
			ChartControl.PreviewMouseLeftButtonDown += OnChartDown;
			ChartControl.PreviewMouseMove += OnChartMove;
			ChartControl.PreviewMouseLeftButtonUp += OnChartUp;
			mouseHooked = true;
		}

		private void UnhookMouse()
		{
			if (!mouseHooked || ChartControl == null) return;
			ChartControl.PreviewMouseLeftButtonDown -= OnChartDown;
			ChartControl.PreviewMouseMove -= OnChartMove;
			ChartControl.PreviewMouseLeftButtonUp -= OnChartUp;
			mouseHooked = false;
		}

		private ChartScale PriceScale()
		{
			if (ChartPanel == null) return null;
			ChartScale found = null;
			foreach (ChartScale scale in ChartPanel.Scales)
			{
				found = scale;
				if (scale.ScaleJustification == ScaleJustification.Right) return scale;
			}
			return found;
		}

		private int HitMode(Point p)
		{
			if (!drawingReady || ChartPanel == null) return 0;
			if (p.X < ChartPanel.ActualWidth * (TextoALaDerecha ? 0.35 : 0.15)) return 0;
			ChartScale scale = PriceScale();
			if (scale == null) return 0;
			if (Math.Abs(p.Y - scale.GetYByValue(stopPrice)) <= 8) return 2;
			if (Math.Abs(p.Y - scale.GetYByValue(entryPrice)) <= 8) return 1;
			double dist = Math.Abs(entryPrice - stopPrice);
			int sign = stopPrice < entryPrice ? 1 : -1;
			double[] ratios;
			int[] weights;
			CollectTargets(out ratios, out weights);
			for (int i = 0; i < ratios.Length && i < 5; i++)
			{
				if (weights[i] <= 0 || ratios[i] <= 0) continue;
				double tp = entryPrice + sign * dist * ratios[i];
				if (Math.Abs(p.Y - scale.GetYByValue(tp)) <= 8) return 4 + i;
			}
			float y1 = scale.GetYByValue(entryPrice);
			float y2 = scale.GetYByValue(stopPrice);
			if (p.Y > Math.Min(y1, y2) && p.Y < Math.Max(y1, y2)) return 3;
			return 0;
		}

		private void OnChartDown(object sender, MouseButtonEventArgs e)
		{
			if (ChartPanel == null) return;
			int mode = HitMode(e.GetPosition(ChartPanel));
			if (mode == 0) return;
			dragMode = mode;
			e.Handled = true;
		}

		private void OnChartMove(object sender, MouseEventArgs e)
		{
			if (dragMode == 0 || ChartPanel == null) return;
			ChartScale scale = PriceScale();
			if (scale == null) return;
			double price = RoundTick(scale.GetValueByY((float)e.GetPosition(ChartPanel).Y));
			if (price <= 0) return;
			bool longSide = stopPrice < entryPrice;
			if (dragMode == 1) entryPrice = Snap(price, false, longSide);
			else if (dragMode == 2) stopPrice = Snap(price, true, entryPrice >= stopPrice);
			else if (dragMode == 3)
			{
				double delta = price - entryPrice;
				entryPrice = RoundTick(entryPrice + delta);
				stopPrice = RoundTick(stopPrice + delta);
			}
			else if (dragMode >= 4)
			{
				int index = dragMode - 4;
				double dist = Math.Abs(entryPrice - stopPrice);
				if (dist > 0)
				{
					double ratio = Math.Abs(price - entryPrice) / dist;
					if (ratio < 0.1) ratio = 0.1;
					if (ratio > 50) ratio = 50;
					SetRatio(index, Math.Round(ratio, 2));
				}
			}
			if (dragMode == 1 || dragMode == 2)
			{
				double tick = MinTick();
				if (tick > 0 && Math.Abs(entryPrice - stopPrice) < tick)
					stopPrice = RoundTick(entryPrice - (longSide ? tick * 4 : -tick * 4));
			}
			qtyPinned = false;
			PublishSize(false);
			e.Handled = true;
		}

		private void OnChartUp(object sender, MouseButtonEventArgs e)
		{
			if (dragMode == 0) return;
			dragMode = 0;
			PublishSize(true);
			e.Handled = true;
		}

		private void SetRatio(int index, double ratio)
		{
			if (index == 0) Tp1R = ratio;
			else if (index == 1) Tp2R = ratio;
			else if (index == 2) Tp3R = ratio;
			else if (index == 3) Tp4R = ratio;
			else if (index == 4) Tp5R = ratio;
		}

		private double Snap(double price, bool isStop, bool isLong)
		{
			price = RoundTick(price);
			if (!ImanActivo) return price;
			double tick = MinTick();
			if (tick <= 0) return price;
			double best = 0;
			double bestDist = ImanTicks * tick + tick;
			double[] magnets = new double[] { priorHigh, priorLow, sessionVwap };
			for (int i = 0; i < magnets.Length; i++)
			{
				if (magnets[i] <= 0) continue;
				double d = Math.Abs(price - magnets[i]);
				if (d < bestDist) { bestDist = d; best = magnets[i]; }
			}
			if (best <= 0) return price;
			if (!isStop || MargenTicks <= 0) return RoundTick(best);
			return RoundTick(isLong ? best - MargenTicks * tick : best + MargenTicks * tick);
		}

		private void PublishSize(bool writeAtm)
		{
			if (!drawingReady) return;
			double dist = Math.Abs(entryPrice - stopPrice);
			SizeQuote q = ComputeSize(dist);
			if (q.Block == "" && q.Contracts >= 1 && AutoCantidad && !qtyPinned)
			{
				qty = q.Contracts;
				if (qtyText != null) qtyText.Text = qty.ToString(CultureInfo.InvariantCulture);
				if (AutoChartTrader) PushChartTraderQty(q.Contracts);
			}
			RefreshPlanText();
			if (writeAtm && q.Contracts >= 1 && (DateTime.UtcNow - lastPublishUtc).TotalMilliseconds > 400)
			{
				lastPublishUtc = DateTime.UtcNow;
				TradePlan ghost = plan;
				plan = new TradePlan { StopPts = dist, Ratios = RatiosNow(), Weights = WeightsNow(), Contracts = q.Contracts, Sign = stopPrice < entryPrice ? 1 : -1 };
				WriteAtm();
				plan = ghost;
			}
		}

		private double[] RatiosNow()
		{
			double[] ratios;
			int[] weights;
			CollectTargets(out ratios, out weights);
			return ratios;
		}

		private int[] WeightsNow()
		{
			double[] ratios;
			int[] weights;
			CollectTargets(out ratios, out weights);
			return weights;
		}

		private void PushChartTraderQty(int contracts)
		{
			try
			{
				if (ChartControl == null || contracts < 1) return;
				object chart = null;
				foreach (string name in new string[] { "OwnerChart", "Chart" })
				{
					System.Reflection.PropertyInfo prop = ChartControl.GetType().GetProperty(name, System.Reflection.BindingFlags.Instance | System.Reflection.BindingFlags.Public | System.Reflection.BindingFlags.NonPublic);
					if (prop == null) continue;
					chart = prop.GetValue(ChartControl, null);
					if (chart != null) break;
				}
				if (chart == null) chart = Window.GetWindow(ChartControl);
				if (chart == null) return;
				System.Reflection.PropertyInfo ctProp = chart.GetType().GetProperty("ChartTrader", System.Reflection.BindingFlags.Instance | System.Reflection.BindingFlags.Public | System.Reflection.BindingFlags.NonPublic);
				object chartTrader = ctProp == null ? null : ctProp.GetValue(chart, null);
				if (chartTrader == null) return;
				System.Reflection.PropertyInfo qtyProp = chartTrader.GetType().GetProperty("Quantity", System.Reflection.BindingFlags.Instance | System.Reflection.BindingFlags.Public | System.Reflection.BindingFlags.NonPublic);
				if (qtyProp == null || !qtyProp.CanWrite) return;
				if (qtyProp.PropertyType == typeof(int)) qtyProp.SetValue(chartTrader, contracts, null);
				else if (qtyProp.PropertyType == typeof(double)) qtyProp.SetValue(chartTrader, (double)contracts, null);
			}
			catch (Exception) { }
		}

		private void PlaceHotbar()
		{
			if (hotbar == null || ChartPanel == null || !drawingReady) return;
			ChartScale scale = PriceScale();
			if (scale == null) return;
			float y = scale.GetYByValue(entryPrice);
			double x = ChartPanel.ActualWidth * anchorFraction;
			if (double.IsNaN(x) || x < 8) x = 80;
			hotbar.Margin = new Thickness(x, Math.Max(8, y + 18), 0, 0);
			hotbar.Visibility = MostrarPlano ? Visibility.Visible : Visibility.Collapsed;
		}

		private void WatchAlert()
		{
			if (!AlertasActivas || !drawingReady || MinTick() <= 0 || lastPrice <= 0) return;
			double ticks = Math.Abs(lastPrice - entryPrice) / MinTick();
			if (ticks > AlertTicks) { alertArmed = true; return; }
			if (!alertArmed || (DateTime.UtcNow - lastAlertUtc).TotalSeconds < 20) return;
			alertArmed = false;
			lastAlertUtc = DateTime.UtcNow;
			string msg = "Precio a " + ticks.ToString("0", CultureInfo.InvariantCulture) + " ticks de la entrada dibujada (" + Px(entryPrice) + ").";
			lastMoveText = msg;
			try
			{
				string wav = Path.Combine(Globals.InstallDir, "sounds", "Alert1.wav");
				if (!File.Exists(wav)) wav = "";
				Alert("TAV2NEAR", Priority.Medium, msg, wav, 20, Brushes.Goldenrod, Brushes.Black);
			}
			catch (Exception) { }
		}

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
			DateTime utc = DateTime.UtcNow;
			text += "  ·  " + GlobexState(utc);
			text += "  ·  " + ZoneClock(utc, "Eastern Standard Time", "NY");
			text += "  ·  " + ZoneClock(utc, "GMT Standard Time", "Lon");
			text += "  ·  " + ZoneClock(utc, "Tokyo Standard Time", "Tok");
			clockText.Text = text;
			if (clockMarkets != null)
				clockMarkets.Text = GlobexState(utc) + "\n" + ZoneClock(utc, "Eastern Standard Time", "Nueva York") + "\n" + ZoneClock(utc, "GMT Standard Time", "Londres") + "\n" + ZoneClock(utc, "Tokyo Standard Time", "Tokio");
			if (planText != null && plan == null) RefreshPlanText();
		}

		private static string ZoneClock(DateTime utc, string zoneId, string label)
		{
			try
			{
				TimeZoneInfo zone = TimeZoneInfo.FindSystemTimeZoneById(zoneId);
				DateTime local = TimeZoneInfo.ConvertTimeFromUtc(utc, zone);
				return label + " " + local.ToString("HH:mm", CultureInfo.InvariantCulture);
			}
			catch (Exception) { return label; }
		}

		private static string GlobexState(DateTime utc)
		{
			try
			{
				TimeZoneInfo zone = TimeZoneInfo.FindSystemTimeZoneById("Eastern Standard Time");
				DateTime local = TimeZoneInfo.ConvertTimeFromUtc(utc, zone);
				int min = local.Hour * 60 + local.Minute;
				bool open = false;
				if (local.DayOfWeek == DayOfWeek.Saturday) open = false;
				else if (local.DayOfWeek == DayOfWeek.Sunday) open = min >= 18 * 60;
				else if (local.DayOfWeek == DayOfWeek.Friday) open = min < 17 * 60;
				else open = min < 17 * 60 || min >= 18 * 60;
				return "Globex " + local.ToString("HH:mm", CultureInfo.InvariantCulture) + (open ? " abierto" : " cerrado");
			}
			catch (Exception) { return "Globex"; }
		}
		#endregion

		#region Barra 9 - Diario y plantilla
		private string JournalPath()
		{
			return Path.Combine(DataDir(), "journal.csv");
		}

		private string TryCapture()
		{
			try
			{
				if (ChartControl == null) return "";
				int w = (int)Math.Max(1, ChartControl.ActualWidth);
				int h = (int)Math.Max(1, ChartControl.ActualHeight);
				if (w < 20 || h < 20 || w > 4000 || h > 4000) return "";
				System.Windows.Media.Imaging.RenderTargetBitmap rtb = new System.Windows.Media.Imaging.RenderTargetBitmap(w, h, 96, 96, PixelFormats.Pbgra32);
				rtb.Render(ChartControl);
				System.Windows.Media.Imaging.PngBitmapEncoder enc = new System.Windows.Media.Imaging.PngBitmapEncoder();
				enc.Frames.Add(System.Windows.Media.Imaging.BitmapFrame.Create(rtb));
				string path = Path.Combine(DataDir(), DateTime.UtcNow.ToString("yyyyMMdd-HHmmss", CultureInfo.InvariantCulture) + ".png");
				using (FileStream fs = new FileStream(path, FileMode.Create, FileAccess.Write)) enc.Save(fs);
				if (new FileInfo(path).Length < 2048)
				{
					File.Delete(path);
					return "";
				}
				return path;
			}
			catch (Exception) { return ""; }
		}

		private void WriteJournal(TradePlan t, double pnl, double realR, string shot)
		{
			try
			{
				string path = JournalPath();
				bool header = !File.Exists(path);
				using (StreamWriter w = new StreamWriter(path, true, Encoding.UTF8))
				{
					if (header) w.WriteLine("utc,cuenta,instrumento,lado,entrada,stop_pts,objetivo_pts,atr_pts,hora_local,pnl,planned_r,real_r,contratos,riesgo_usd,captura");
					w.WriteLine(string.Join(",", new string[]
					{
						DateTime.UtcNow.ToString("o", CultureInfo.InvariantCulture),
						t.AccountName,
						Instrument.FullName.Replace(",", " "),
						t.Sign > 0 ? "LONG" : "SHORT",
						t.Entry.ToString("0.#####", CultureInfo.InvariantCulture),
						t.StopPts.ToString("0.##", CultureInfo.InvariantCulture),
						t.TargetPts.ToString("0.##", CultureInfo.InvariantCulture),
						t.AtrPts.ToString("0.##", CultureInfo.InvariantCulture),
						(t.OpenedUtc == DateTime.MinValue ? DateTime.Now : t.OpenedUtc.ToLocalTime()).Hour.ToString(CultureInfo.InvariantCulture),
						pnl.ToString("0.00", CultureInfo.InvariantCulture),
						t.PlannedR.ToString("0.00", CultureInfo.InvariantCulture),
						realR.ToString("0.00", CultureInfo.InvariantCulture),
						t.Contracts.ToString(CultureInfo.InvariantCulture),
						t.RiskUsd.ToString("0.00", CultureInfo.InvariantCulture),
						(shot ?? "").Replace(",", " ")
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

		private string DefaultsPath()
		{
			return Path.Combine(DataDir(), "default.ini");
		}

		private void SaveDefaults()
		{
			try
			{
				StringBuilder sb = new StringBuilder();
				sb.AppendLine("modo=" + (ModoRiesgo == Tav2RiskMode.Dinero ? "dinero" : "porcentaje"));
				sb.AppendLine("dinero=" + RiesgoDinero.ToString(CultureInfo.InvariantCulture));
				sb.AppendLine("pct=" + RiesgoPorcentaje.ToString(CultureInfo.InvariantCulture));
				sb.AppendLine("max=" + MaxContratos.ToString(CultureInfo.InvariantCulture));
				sb.AppendLine("auto=" + (AutoCantidad ? "1" : "0"));
				sb.AppendLine("chart=" + (AutoChartTrader ? "1" : "0"));
				sb.AppendLine("confirm=" + (ConfirmarOrdenes ? "1" : "0"));
				sb.AppendLine("micro=" + (SugerirMicro ? "1" : "0"));
				sb.AppendLine("comision=" + ComisionPorLado.ToString(CultureInfo.InvariantCulture));
				sb.AppendLine("slip=" + SlippageTicks.ToString(CultureInfo.InvariantCulture));
				sb.AppendLine("daily=" + PerdidaMaximaDiaria.ToString(CultureInfo.InvariantCulture));
				sb.AppendLine("dd=" + TrailingDrawdownMax.ToString(CultureInfo.InvariantCulture));
				sb.AppendLine("be=" + BreakEvenEnR.ToString(CultureInfo.InvariantCulture));
				sb.AppendLine("beTicks=" + BeOffsetTicks.ToString(CultureInfo.InvariantCulture));
				sb.AppendLine("trailFrom=" + TrailingDesdeR.ToString(CultureInfo.InvariantCulture));
				sb.AppendLine("trailDist=" + DistanciaTrailingR.ToString(CultureInfo.InvariantCulture));
				sb.AppendLine("trailMode=" + (ModoTrailing == Tav2TrailMode.Estructura ? "estructura" : "atr"));
				sb.AppendLine("textoDer=" + (TextoALaDerecha ? "1" : "0"));
				sb.AppendLine("sombra=" + (SombraActiva ? "1" : "0"));
				sb.AppendLine("opacidad=" + OpacidadSombra.ToString(CultureInfo.InvariantCulture));
				sb.AppendLine("tp=" + Flag(Tp1On) + "," + Tp1R.ToString(CultureInfo.InvariantCulture) + "," + Tp1Pct
					+ ";" + Flag(Tp2On) + "," + Tp2R.ToString(CultureInfo.InvariantCulture) + "," + Tp2Pct
					+ ";" + Flag(Tp3On) + "," + Tp3R.ToString(CultureInfo.InvariantCulture) + "," + Tp3Pct
					+ ";" + Flag(Tp4On) + "," + Tp4R.ToString(CultureInfo.InvariantCulture) + "," + Tp4Pct
					+ ";" + Flag(Tp5On) + "," + Tp5R.ToString(CultureInfo.InvariantCulture) + "," + Tp5Pct);
				sb.AppendLine("ver=" + Flag(VerContratos) + Flag(VerPorcentaje) + Flag(VerDineroContrato) + Flag(VerDineroTotal) + Flag(VerPuntos) + Flag(VerTicks) + Flag(VerPrecios) + Flag(VerRatios) + Flag(VerEtiquetas));
				sb.AppendLine("entrada=" + BrushHex(ColorEntrada, "2563EB"));
				sb.AppendLine("stop=" + BrushHex(ColorStop, "DC2626"));
				sb.AppendLine("objetivo=" + BrushHex(ColorObjetivo, "16A34A"));
				sb.AppendLine("copy=" + (ActivarCopytrading ? "1" : "0"));
				sb.AppendLine("copyCuentas=" + (CuentasSeguidoras ?? "").Replace("\r", " ").Replace("\n", " "));
				sb.AppendLine("copySize=" + (TamanoCopia == Tav2CopySize.RiesgoPropio ? "riesgo" : TamanoCopia == Tav2CopySize.AsignacionManual ? "manual" : "igual"));
				sb.AppendLine("copyStop=" + (StopCopia == Tav2CopyStop.Local ? "local" : "replicada"));
				sb.AppendLine("copyTope=" + TopeCopia.ToString(CultureInfo.InvariantCulture));
				File.WriteAllText(DefaultsPath(), sb.ToString(), Encoding.UTF8);
			}
			catch (Exception ex)
			{
				SetStatus("No se pudo guardar la plantilla: " + ex.Message);
			}
		}

		private static string Flag(bool value)
		{
			return value ? "1" : "0";
		}

		private void LoadDefaults()
		{
			try
			{
				string path = DefaultsPath();
				if (!File.Exists(path)) return;
				Dictionary<string, string> map = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
				foreach (string line in File.ReadAllLines(path))
				{
					int eq = line.IndexOf('=');
					if (eq > 0) map[line.Substring(0, eq)] = line.Substring(eq + 1);
				}
				string modo;
				if (map.TryGetValue("modo", out modo)) ModoRiesgo = modo == "dinero" ? Tav2RiskMode.Dinero : Tav2RiskMode.Porcentaje;
				RiesgoDinero = ReadD(map, "dinero", RiesgoDinero);
				RiesgoPorcentaje = ReadD(map, "pct", RiesgoPorcentaje);
				MaxContratos = (int)ReadD(map, "max", MaxContratos);
				AutoCantidad = ReadB(map, "auto", AutoCantidad);
				AutoChartTrader = ReadB(map, "chart", AutoChartTrader);
				ConfirmarOrdenes = ReadB(map, "confirm", ConfirmarOrdenes);
				SugerirMicro = ReadB(map, "micro", SugerirMicro);
				ComisionPorLado = ReadD(map, "comision", ComisionPorLado);
				SlippageTicks = (int)ReadD(map, "slip", SlippageTicks);
				PerdidaMaximaDiaria = ReadD(map, "daily", PerdidaMaximaDiaria);
				TrailingDrawdownMax = ReadD(map, "dd", TrailingDrawdownMax);
				BreakEvenEnR = ReadD(map, "be", BreakEvenEnR);
				BeOffsetTicks = (int)ReadD(map, "beTicks", BeOffsetTicks);
				TrailingDesdeR = ReadD(map, "trailFrom", TrailingDesdeR);
				DistanciaTrailingR = ReadD(map, "trailDist", DistanciaTrailingR);
				string tm;
				if (map.TryGetValue("trailMode", out tm)) ModoTrailing = tm == "estructura" ? Tav2TrailMode.Estructura : Tav2TrailMode.Atr;
				TextoALaDerecha = ReadB(map, "textoDer", TextoALaDerecha);
				SombraActiva = ReadB(map, "sombra", SombraActiva);
				OpacidadSombra = (int)ReadD(map, "opacidad", OpacidadSombra);
				string tp;
				if (map.TryGetValue("tp", out tp)) ApplyTp(tp);
				string ver;
				if (map.TryGetValue("ver", out ver) && ver.Length >= 9)
				{
					VerContratos = ver[0] == '1';
					VerPorcentaje = ver[1] == '1';
					VerDineroContrato = ver[2] == '1';
					VerDineroTotal = ver[3] == '1';
					VerPuntos = ver[4] == '1';
					VerTicks = ver[5] == '1';
					VerPrecios = ver[6] == '1';
					VerRatios = ver[7] == '1';
					VerEtiquetas = ver[8] == '1';
				}
				string hex;
				if (map.TryGetValue("entrada", out hex)) ColorEntrada = HexBrush(hex, 37, 99, 235);
				if (map.TryGetValue("stop", out hex)) ColorStop = HexBrush(hex, 220, 38, 38);
				if (map.TryGetValue("objetivo", out hex)) ColorObjetivo = HexBrush(hex, 22, 163, 74);
				ActivarCopytrading = ReadB(map, "copy", ActivarCopytrading);
				string cuentas;
				if (map.TryGetValue("copyCuentas", out cuentas)) CuentasSeguidoras = cuentas;
				string copySize;
				if (map.TryGetValue("copySize", out copySize))
					TamanoCopia = copySize == "riesgo" ? Tav2CopySize.RiesgoPropio : copySize == "manual" ? Tav2CopySize.AsignacionManual : Tav2CopySize.Igual;
				string copyStop;
				if (map.TryGetValue("copyStop", out copyStop))
					StopCopia = copyStop == "local" ? Tav2CopyStop.Local : Tav2CopyStop.Replicada;
				TopeCopia = (int)ReadD(map, "copyTope", TopeCopia);
			}
			catch (Exception) { }
		}

		private static double ReadD(Dictionary<string, string> map, string key, double fallback)
		{
			string raw;
			double v;
			if (map.TryGetValue(key, out raw) && double.TryParse(raw, NumberStyles.Float, CultureInfo.InvariantCulture, out v)) return v;
			return fallback;
		}

		private static bool ReadB(Dictionary<string, string> map, string key, bool fallback)
		{
			string raw;
			if (!map.TryGetValue(key, out raw)) return fallback;
			return raw == "1";
		}

		private void ApplyTp(string raw)
		{
			string[] parts = raw.Split(';');
			if (parts.Length < 5) return;
			bool on;
			double ratio;
			int pct;
			ReadTp(parts[0], out on, out ratio, out pct); Tp1On = on; Tp1R = ratio; Tp1Pct = pct;
			ReadTp(parts[1], out on, out ratio, out pct); Tp2On = on; Tp2R = ratio; Tp2Pct = pct;
			ReadTp(parts[2], out on, out ratio, out pct); Tp3On = on; Tp3R = ratio; Tp3Pct = pct;
			ReadTp(parts[3], out on, out ratio, out pct); Tp4On = on; Tp4R = ratio; Tp4Pct = pct;
			ReadTp(parts[4], out on, out ratio, out pct); Tp5On = on; Tp5R = ratio; Tp5Pct = pct;
		}

		private static void ReadTp(string raw, out bool on, out double ratio, out int pct)
		{
			on = false;
			ratio = 1;
			pct = 0;
			string[] bits = raw.Split(',');
			if (bits.Length < 3) return;
			on = bits[0] == "1";
			double.TryParse(bits[1], NumberStyles.Float, CultureInfo.InvariantCulture, out ratio);
			int.TryParse(bits[2], NumberStyles.Integer, CultureInfo.InvariantCulture, out pct);
		}
		#endregion
	}
}

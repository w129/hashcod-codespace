// hashcod-shogi: el motor de Shogi de la plataforma (internal/shogi) como orden de una sola llamada. Lee una petición JSON por
// stdin y escribe la respuesta JSON por stdout; no guarda nada (la partida la guarda shogi-lib.php).
//
//	echo '{"op":"state","record":{"moves":["7g7f"]}}' | hashcod-shogi
//
// Operaciones: state, move, ai, hint, undo, resign, declare, kif, validate, handicaps.
package main

import (
	"encoding/json"
	"fmt"
	"io"
	"os"
	"time"

	"opencriptg.local/desktop/internal/shogi"
)

type request struct {
	Op     string         `json:"op"`
	Record shogi.Record   `json:"record"`
	Move   string         `json:"move"`
	Level  int            `json:"level"`
	Seed   int64          `json:"seed"`
	By     string         `json:"by"`
	Count  int            `json:"count"`
	SFEN   string         `json:"sfen"`
	Meta   shogi.KIFMeta  `json:"meta"`
}

type engineInfo struct {
	USI       string   `json:"usi"`
	KIF       string   `json:"kif"`
	Western   string   `json:"western"`
	Score     int      `json:"score"`     // desde el bando que movió
	EvalBlack int      `json:"evalBlack"` // desde sente (para la barra de ventaja)
	Depth     int      `json:"depth"`
	Nodes     int      `json:"nodes"`
	Mate      int      `json:"mate"`
	PV        []string `json:"pv"`
	Ms        int64    `json:"ms"`
}

func main() {
	out := json.NewEncoder(os.Stdout)
	out.SetEscapeHTML(false)
	res, err := run(os.Stdin)
	if err != nil {
		_ = out.Encode(map[string]any{"ok": false, "error": err.Error()})
		os.Exit(0)
	}
	res["ok"] = true
	_ = out.Encode(res)
}

func run(in io.Reader) (map[string]any, error) {
	raw, err := io.ReadAll(io.LimitReader(in, 1<<20))
	if err != nil {
		return nil, err
	}
	var req request
	if err := json.Unmarshal(raw, &req); err != nil {
		return nil, fmt.Errorf("petición no válida")
	}
	if len(req.Record.Moves) > shogi.MaxMoves+1 {
		return nil, fmt.Errorf("demasiadas jugadas")
	}
	switch req.Op {
	case "handicaps":
		return map[string]any{"handicaps": shogi.Handicaps}, nil
	case "validate":
		p, err := shogi.ParseSFEN(req.SFEN)
		if err != nil {
			return nil, err
		}
		g, err := shogi.Replay(shogi.Record{Start: p.SFEN()})
		if err != nil {
			return nil, err
		}
		if st := g.State(); st.Status != "playing" {
			return nil, fmt.Errorf("esa posición ya está terminada: %s", st.Reason)
		}
		return map[string]any{"sfen": g.Rec.Start}, nil
	}
	g, err := shogi.Replay(req.Record)
	if err != nil {
		return nil, err
	}
	playing := g.State().Status == "playing"
	switch req.Op {
	case "state":
	case "move":
		if !playing {
			return nil, fmt.Errorf("la partida ya terminó")
		}
		m, err := shogi.ParseUSI(req.Move)
		if err != nil || !g.Pos.IsLegal(m) {
			return nil, fmt.Errorf("esa jugada no es legal")
		}
		req.Record.Moves = append(g.Rec.Moves, m.USI())
	case "ai", "hint":
		if !playing {
			return nil, fmt.Errorf("la partida ya terminó")
		}
		started := time.Now()
		r, ok := shogi.Search(g.Pos, g.Keys[:len(g.Keys)-1], shogi.Level(req.Level, req.Seed))
		if !ok {
			return nil, fmt.Errorf("no hay jugadas legales")
		}
		info := describe(g, r, started)
		if req.Op == "hint" {
			return map[string]any{"state": g.State(), "record": g.Rec, "hint": info}, nil
		}
		req.Record.Moves = append(g.Rec.Moves, r.Move.USI())
		ng, err := shogi.Replay(shogi.Record{Start: g.Rec.Start, Moves: req.Record.Moves})
		if err != nil {
			return nil, err
		}
		return map[string]any{"state": ng.State(), "record": ng.Rec, "ai": info}, nil
	case "undo":
		n := req.Count
		if n < 1 {
			n = 1
		}
		if n > len(g.Rec.Moves) {
			n = len(g.Rec.Moves)
		}
		req.Record.Moves = g.Rec.Moves[:len(g.Rec.Moves)-n]
		req.Record.Ending = nil
	case "resign":
		if !playing {
			return nil, fmt.Errorf("la partida ya terminó")
		}
		if req.By != "b" && req.By != "w" {
			return nil, fmt.Errorf("falta quién abandona")
		}
		req.Record = shogi.Record{Start: g.Rec.Start, Moves: g.Rec.Moves, Ending: &shogi.Ending{Kind: "resign", By: req.By}}
	case "declare":
		if !playing {
			return nil, fmt.Errorf("la partida ya terminó")
		}
		d := g.Pos.Declaration()
		if !d.Allowed {
			return nil, fmt.Errorf("todavía no se puede declarar: rey en el campo rival %v, %d de 10 piezas allí, %d de %d puntos", d.KingInCamp, d.PiecesInCamp, d.Points, d.Need)
		}
		req.Record = shogi.Record{Start: g.Rec.Start, Moves: g.Rec.Moves, Ending: &shogi.Ending{Kind: "declare", By: g.Pos.Side.String()}}
	case "kif":
		return map[string]any{"kif": g.KIF(req.Meta)}, nil
	default:
		return nil, fmt.Errorf("operación desconocida")
	}
	if req.Op != "state" {
		req.Record.Start = g.Rec.Start
		ng, err := shogi.Replay(req.Record)
		if err != nil {
			return nil, err
		}
		g = ng
	}
	return map[string]any{"state": g.State(), "record": g.Rec}, nil
}

func describe(g *shogi.Game, r shogi.Result, started time.Time) engineInfo {
	p := g.Pos
	legal := p.LegalMoves()
	prevTo := -1
	if n := len(g.Rec.Moves); n > 0 {
		if m, err := shogi.ParseUSI(g.Rec.Moves[n-1]); err == nil {
			prevTo = int(m.To)
		}
	}
	info := engineInfo{USI: r.Move.USI(), KIF: p.KIF(r.Move, prevTo), Western: p.Western(r.Move, legal), Score: r.Score, Depth: r.Depth,
		Nodes: r.Nodes, Mate: r.Mate, PV: []string{}, Ms: time.Since(started).Milliseconds()}
	info.EvalBlack = r.Score
	if p.Side == shogi.White {
		info.EvalBlack = -r.Score
	}
	for _, m := range r.PV {
		info.PV = append(info.PV, m.USI())
	}
	return info
}

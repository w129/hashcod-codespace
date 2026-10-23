// A small command interpreter over six REAL data structures from github.com/emirpasic/gods/v2 (BSD-2-Clause,
// Emir Pasic) — the library's own types and methods, not reimplemented. Compiled with GOOS=js GOARCH=wasm
// (see build.sh) and exposed to the page as a single JS function, godsEval(script) -> string, through
// syscall/js. Mirrors stack-vm's "one call, one program, textual output" contract so OpenCode's `ds_eval`
// tool (opencode-build/src/tools.js) can treat both engines the same way.
//
// Script is one command per line:
//
//	stack push <v> | stack pop | stack peek
//	queue enqueue <v> | queue dequeue | queue peek
//	list add <v> | list get <i> | list remove <i> | list contains <v>
//	set add <v> | set remove <v> | set contains <v>
//	map put <k> <v> | map get <k> | map remove <k>
//	heap push <int> | heap pop | heap peek
//	values <stack|queue|list|set|map|heap>   (prints the whole structure)
//	# comment / blank lines are ignored
package main

import (
	"fmt"
	"strconv"
	"strings"
	"syscall/js"

	"github.com/emirpasic/gods/v2/lists/arraylist"
	"github.com/emirpasic/gods/v2/maps/hashmap"
	"github.com/emirpasic/gods/v2/queues/arrayqueue"
	"github.com/emirpasic/gods/v2/sets/hashset"
	"github.com/emirpasic/gods/v2/stacks/arraystack"
	"github.com/emirpasic/gods/v2/trees/binaryheap"
)

func run(script string) string {
	var out strings.Builder

	theStack := arraystack.New[string]()
	theQueue := arrayqueue.New[string]()
	theList := arraylist.New[string]()
	theSet := hashset.New[string]()
	theMap := hashmap.New[string, string]()
	theHeap := binaryheap.New[int]()

	printLn := func(format string, a ...any) { fmt.Fprintf(&out, format, a...); out.WriteByte('\n') }
	errLn := func(format string, a ...any) { fmt.Fprint(&out, "? "); fmt.Fprintf(&out, format, a...); out.WriteByte('\n') }

	for lineNo, rawLine := range strings.Split(script, "\n") {
		line := strings.TrimSpace(rawLine)
		if line == "" || strings.HasPrefix(line, "#") {
			continue
		}
		fields := strings.Fields(line)
		head := fields[0]
		arg := func(i int) (string, bool) { return at(fields, i) }

		switch head {
		case "stack":
			op, _ := arg(1)
			switch op {
			case "push":
				v, ok := arg(2)
				if !ok {
					errLn("línea %d: 'stack push' necesita un valor", lineNo+1)
					continue
				}
				theStack.Push(v)
				printLn("stack push %s", v)
			case "pop":
				v, ok := theStack.Pop()
				if !ok {
					printLn("stack pop: (vacío)")
				} else {
					printLn("stack pop -> %s", v)
				}
			case "peek":
				v, ok := theStack.Peek()
				if !ok {
					printLn("stack peek: (vacío)")
				} else {
					printLn("stack peek -> %s", v)
				}
			default:
				errLn("línea %d: operación de stack desconocida: %q", lineNo+1, op)
			}
		case "queue":
			op, _ := arg(1)
			switch op {
			case "enqueue":
				v, ok := arg(2)
				if !ok {
					errLn("línea %d: 'queue enqueue' necesita un valor", lineNo+1)
					continue
				}
				theQueue.Enqueue(v)
				printLn("queue enqueue %s", v)
			case "dequeue":
				v, ok := theQueue.Dequeue()
				if !ok {
					printLn("queue dequeue: (vacía)")
				} else {
					printLn("queue dequeue -> %s", v)
				}
			case "peek":
				v, ok := theQueue.Peek()
				if !ok {
					printLn("queue peek: (vacía)")
				} else {
					printLn("queue peek -> %s", v)
				}
			default:
				errLn("línea %d: operación de queue desconocida: %q", lineNo+1, op)
			}
		case "list":
			op, _ := arg(1)
			switch op {
			case "add":
				v, ok := arg(2)
				if !ok {
					errLn("línea %d: 'list add' necesita un valor", lineNo+1)
					continue
				}
				theList.Add(v)
				printLn("list add %s", v)
			case "get":
				idxStr, ok := arg(2)
				idx, err := strconv.Atoi(idxStr)
				if !ok || err != nil {
					errLn("línea %d: 'list get' necesita un índice entero", lineNo+1)
					continue
				}
				v, found := theList.Get(idx)
				if !found {
					printLn("list get %d: fuera de rango", idx)
				} else {
					printLn("list get %d -> %s", idx, v)
				}
			case "remove":
				idxStr, ok := arg(2)
				idx, err := strconv.Atoi(idxStr)
				if !ok || err != nil {
					errLn("línea %d: 'list remove' necesita un índice entero", lineNo+1)
					continue
				}
				theList.Remove(idx)
				printLn("list remove %d", idx)
			case "contains":
				v, ok := arg(2)
				if !ok {
					errLn("línea %d: 'list contains' necesita un valor", lineNo+1)
					continue
				}
				printLn("list contains %s -> %t", v, theList.Contains(v))
			default:
				errLn("línea %d: operación de list desconocida: %q", lineNo+1, op)
			}
		case "set":
			op, _ := arg(1)
			switch op {
			case "add":
				v, ok := arg(2)
				if !ok {
					errLn("línea %d: 'set add' necesita un valor", lineNo+1)
					continue
				}
				theSet.Add(v)
				printLn("set add %s", v)
			case "remove":
				v, ok := arg(2)
				if !ok {
					errLn("línea %d: 'set remove' necesita un valor", lineNo+1)
					continue
				}
				theSet.Remove(v)
				printLn("set remove %s", v)
			case "contains":
				v, ok := arg(2)
				if !ok {
					errLn("línea %d: 'set contains' necesita un valor", lineNo+1)
					continue
				}
				printLn("set contains %s -> %t", v, theSet.Contains(v))
			default:
				errLn("línea %d: operación de set desconocida: %q", lineNo+1, op)
			}
		case "map":
			op, _ := arg(1)
			switch op {
			case "put":
				k, kok := arg(2)
				v, vok := arg(3)
				if !kok || !vok {
					errLn("línea %d: 'map put' necesita clave y valor", lineNo+1)
					continue
				}
				theMap.Put(k, v)
				printLn("map put %s %s", k, v)
			case "get":
				k, ok := arg(2)
				if !ok {
					errLn("línea %d: 'map get' necesita una clave", lineNo+1)
					continue
				}
				v, found := theMap.Get(k)
				if !found {
					printLn("map get %s -> (no existe)", k)
				} else {
					printLn("map get %s -> %s", k, v)
				}
			case "remove":
				k, ok := arg(2)
				if !ok {
					errLn("línea %d: 'map remove' necesita una clave", lineNo+1)
					continue
				}
				theMap.Remove(k)
				printLn("map remove %s", k)
			default:
				errLn("línea %d: operación de map desconocida: %q", lineNo+1, op)
			}
		case "heap":
			op, _ := arg(1)
			switch op {
			case "push":
				vStr, ok := arg(2)
				v, err := strconv.Atoi(vStr)
				if !ok || err != nil {
					errLn("línea %d: 'heap push' necesita un entero", lineNo+1)
					continue
				}
				theHeap.Push(v)
				printLn("heap push %d", v)
			case "pop":
				v, ok := theHeap.Pop()
				if !ok {
					printLn("heap pop: (vacío)")
				} else {
					printLn("heap pop -> %d", v)
				}
			case "peek":
				v, ok := theHeap.Peek()
				if !ok {
					printLn("heap peek: (vacío)")
				} else {
					printLn("heap peek -> %d", v)
				}
			default:
				errLn("línea %d: operación de heap desconocida: %q", lineNo+1, op)
			}
		case "values":
			which, _ := arg(1)
			switch which {
			case "stack":
				printLn("stack values: %v", theStack.Values())
			case "queue":
				printLn("queue values: %v", theQueue.Values())
			case "list":
				printLn("list values: %v", theList.Values())
			case "set":
				printLn("set values: %v", theSet.Values())
			case "map":
				printLn("map keys: %v values: %v", theMap.Keys(), theMap.Values())
			case "heap":
				printLn("heap values: %v", theHeap.Values())
			default:
				errLn("línea %d: 'values' necesita stack|queue|list|set|map|heap", lineNo+1)
			}
		default:
			errLn("línea %d: comando desconocido: %q", lineNo+1, head)
		}
	}
	return out.String()
}

func at(fields []string, i int) (string, bool) {
	if i < 0 || i >= len(fields) {
		return "", false
	}
	return fields[i], true
}

func main() {
	js.Global().Set("godsEval", js.FuncOf(func(this js.Value, args []js.Value) any {
		if len(args) < 1 {
			return ""
		}
		return run(args[0].String())
	}))
	select {} // keep the Go runtime (and its registered JS callback) alive
}

package docmd

import (
	"regexp"
	"strings"

	"golang.org/x/net/html"
	"golang.org/x/net/html/atom"
)

var reSpaces = regexp.MustCompile(`[ \t\r\n\f]+`)

type mdw struct {
	b      strings.Builder
	list   []listCtx
	inPre  bool
	quote  int
	title  string
	inline strings.Builder
}

type listCtx struct {
	ordered bool
	n       int
}

// HTMLToMD convierte HTML a Markdown (encabezados, párrafos, listas anidadas, tablas, enlaces, énfasis,
// código, citas e imágenes con su texto alternativo). Ignora scripts, estilos y formularios.
func HTMLToMD(src string) (string, string) {
	doc, err := html.Parse(strings.NewReader(src))
	if err != nil {
		return textToMD(src), ""
	}
	w := &mdw{}
	w.block(doc)
	w.flush()
	return w.b.String(), w.title
}

func (w *mdw) prefix() string {
	p := strings.Repeat("> ", w.quote)
	if n := len(w.list); n > 0 {
		p += strings.Repeat("   ", n-1)
	}
	return p
}

// flush escribe el texto en línea acumulado como párrafo.
func (w *mdw) flush() {
	t := strings.TrimSpace(w.inline.String())
	w.inline.Reset()
	if t == "" {
		return
	}
	w.b.WriteString(strings.Repeat("> ", w.quote) + t + "\n\n")
}

func attr(n *html.Node, k string) string {
	for _, a := range n.Attr {
		if a.Key == k {
			return a.Val
		}
	}
	return ""
}

func isBlock(a atom.Atom) bool {
	switch a {
	case atom.P, atom.Div, atom.Section, atom.Article, atom.Main, atom.Header, atom.Footer, atom.Aside, atom.H1, atom.H2, atom.H3, atom.H4, atom.H5, atom.H6,
		atom.Ul, atom.Ol, atom.Li, atom.Pre, atom.Blockquote, atom.Table, atom.Hr, atom.Figure, atom.Dl, atom.Dt, atom.Dd, atom.Body, atom.Html, atom.Nav, atom.Form, atom.Fieldset, atom.Details, atom.Summary:
		return true
	}
	return false
}

func skip(a atom.Atom) bool {
	switch a {
	case atom.Script, atom.Style, atom.Noscript, atom.Template, atom.Svg, atom.Iframe, atom.Object, atom.Button, atom.Select, atom.Input, atom.Textarea, atom.Canvas:
		return true
	}
	return false
}

func (w *mdw) block(n *html.Node) {
	for c := n.FirstChild; c != nil; c = c.NextSibling {
		w.node(c)
	}
}

func (w *mdw) node(n *html.Node) {
	switch n.Type {
	case html.TextNode:
		t := n.Data
		if !w.inPre {
			t = reSpaces.ReplaceAllString(t, " ")
		}
		w.inline.WriteString(escapeMD(t, w.inPre))
		return
	case html.ElementNode:
	default:
		w.block(n)
		return
	}
	if skip(n.DataAtom) {
		return
	}
	switch n.DataAtom {
	case atom.Head:
		for c := n.FirstChild; c != nil; c = c.NextSibling {
			if c.DataAtom == atom.Title && c.FirstChild != nil {
				w.title = strings.TrimSpace(c.FirstChild.Data)
			}
		}
		return
	case atom.H1, atom.H2, atom.H3, atom.H4, atom.H5, atom.H6:
		w.flush()
		lvl := int(n.Data[1] - '0')
		w.block(n)
		t := strings.TrimSpace(reSpaces.ReplaceAllString(w.inline.String(), " "))
		w.inline.Reset()
		if t != "" {
			w.b.WriteString(strings.Repeat("> ", w.quote) + strings.Repeat("#", lvl) + " " + t + "\n\n")
		}
		return
	case atom.Br:
		w.inline.WriteString("  \n" + w.prefix())
		return
	case atom.Hr:
		w.flush()
		w.b.WriteString("---\n\n")
		return
	case atom.Strong, atom.B:
		w.wrap(n, "**")
		return
	case atom.Em, atom.I:
		w.wrap(n, "*")
		return
	case atom.Del, atom.S:
		w.wrap(n, "~~")
		return
	case atom.Code:
		if w.inPre {
			w.block(n)
			return
		}
		w.wrap(n, "`")
		return
	case atom.A:
		start := w.inline.Len()
		w.block(n)
		label := strings.TrimSpace(w.inline.String()[start:])
		href := attr(n, "href")
		if href != "" && label != "" && !strings.HasPrefix(href, "javascript:") && !strings.HasPrefix(href, "#") {
			s := w.inline.String()[:start]
			w.inline.Reset()
			w.inline.WriteString(s + "[" + label + "](" + href + ")")
		}
		return
	case atom.Img:
		if alt := strings.TrimSpace(attr(n, "alt")); alt != "" {
			w.inline.WriteString("![" + alt + "](" + attr(n, "src") + ")")
		}
		return
	case atom.Pre:
		w.flush()
		w.inPre = true
		w.block(n)
		w.inPre = false
		code := strings.Trim(w.inline.String(), "\n")
		w.inline.Reset()
		w.b.WriteString("```\n" + code + "\n```\n\n")
		return
	case atom.Blockquote:
		w.flush()
		w.quote++
		w.block(n)
		w.flush()
		w.quote--
		return
	case atom.Ul, atom.Ol:
		w.flush()
		w.list = append(w.list, listCtx{ordered: n.DataAtom == atom.Ol})
		w.block(n)
		w.flush()
		w.list = w.list[:len(w.list)-1]
		if len(w.list) == 0 {
			w.b.WriteString("\n")
		}
		return
	case atom.Li:
		w.flush()
		mark := "- "
		if k := len(w.list); k > 0 && w.list[k-1].ordered {
			w.list[k-1].n++
			mark = itoa(w.list[k-1].n) + ". "
		}
		start := w.b.Len()
		w.b.WriteString(w.prefix() + mark)
		before := w.b.Len()
		// texto del elemento (las sublistas se escriben aparte)
		for c := n.FirstChild; c != nil; c = c.NextSibling {
			if c.Type == html.ElementNode && (c.DataAtom == atom.Ul || c.DataAtom == atom.Ol) {
				w.lineItem()
				w.node(c)
				continue
			}
			if c.Type == html.ElementNode && c.DataAtom == atom.P {
				w.block(c)
				w.inline.WriteString(" ")
				continue
			}
			w.node(c)
		}
		w.lineItem()
		if w.b.Len() == before {
			s := w.b.String()[:start]
			w.b.Reset()
			w.b.WriteString(s)
		}
		return
	case atom.Table:
		w.flush()
		w.table(n)
		return
	case atom.Dt:
		w.flush()
		w.block(n)
		t := strings.TrimSpace(w.inline.String())
		w.inline.Reset()
		if t != "" {
			w.b.WriteString("**" + t + "**\n\n")
		}
		return
	}
	if isBlock(n.DataAtom) {
		w.flush()
		w.block(n)
		w.flush()
		return
	}
	w.block(n)
}

// lineItem cierra la línea de un elemento de lista.
func (w *mdw) lineItem() {
	t := strings.TrimSpace(w.inline.String())
	w.inline.Reset()
	if t != "" {
		w.b.WriteString(t)
	}
	if !strings.HasSuffix(w.b.String(), "\n") {
		w.b.WriteString("\n")
	}
}

func (w *mdw) wrap(n *html.Node, m string) {
	start := w.inline.Len()
	w.block(n)
	s := w.inline.String()
	inner := s[start:]
	t := strings.TrimSpace(inner)
	if t == "" {
		return
	}
	w.inline.Reset()
	lead := inner[:len(inner)-len(strings.TrimLeft(inner, " "))]
	trail := inner[len(strings.TrimRight(inner, " ")):]
	w.inline.WriteString(s[:start] + lead + m + t + m + trail)
}

func (w *mdw) table(t *html.Node) {
	var rows [][]string
	var walk func(*html.Node)
	walk = func(n *html.Node) {
		for c := n.FirstChild; c != nil; c = c.NextSibling {
			if c.Type != html.ElementNode {
				continue
			}
			switch c.DataAtom {
			case atom.Tr:
				var row []string
				for cell := c.FirstChild; cell != nil; cell = cell.NextSibling {
					if cell.Type == html.ElementNode && (cell.DataAtom == atom.Td || cell.DataAtom == atom.Th) {
						sub := &mdw{}
						sub.block(cell)
						sub.flush()
						row = append(row, strings.TrimSpace(reSpaces.ReplaceAllString(sub.b.String(), " ")))
					}
				}
				rows = append(rows, row)
			case atom.Table:
			default:
				walk(c)
			}
		}
	}
	walk(t)
	if len(rows) > 0 {
		w.b.WriteString(Table(rows) + "\n")
	}
}

var mdEsc = strings.NewReplacer(`\`, `\\`, "*", `\*`, "_", `\_`, "`", "\\`")

func escapeMD(s string, pre bool) string {
	if pre {
		return s
	}
	return mdEsc.Replace(s)
}

func itoa(n int) string {
	if n == 0 {
		return "0"
	}
	var b []byte
	for n > 0 {
		b = append([]byte{byte('0' + n%10)}, b...)
		n /= 10
	}
	return string(b)
}

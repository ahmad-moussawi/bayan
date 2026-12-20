package devapi

import (
	"fmt"
	"strconv"
	"strings"
	"unicode/utf16"
	"unicode/utf8"
)

const (
	maxGraphQLQueryBytes = 256 << 10 // 256 KiB
	maxGraphQLASTDepth   = 16
)

type gqlTokenKind int

const (
	tokEOF gqlTokenKind = iota
	tokBang
	tokDollar
	tokAmp
	tokLParen
	tokRParen
	tokSpread
	tokColon
	tokEquals
	tokAt
	tokLBracket
	tokRBracket
	tokLBrace
	tokPipe
	tokRBrace
	tokName
	tokInt
	tokFloat
	tokString
)

type gqlToken struct {
	kind gqlTokenKind
	val  string
	line int
	col  int
}

type gqlLexer struct {
	src  string
	pos  int
	line int
	col  int
}

func newGQLLexer(src string) *gqlLexer {
	return &gqlLexer{src: src, line: 1, col: 1}
}

func (l *gqlLexer) errorAt(line, col int, format string, args ...any) error {
	return fmt.Errorf("syntax error (%d:%d): %s", line, col, fmt.Sprintf(format, args...))
}

func (l *gqlLexer) peek() byte {
	if l.pos >= len(l.src) {
		return 0
	}
	return l.src[l.pos]
}

func (l *gqlLexer) advance() byte {
	b := l.src[l.pos]
	l.pos++
	if b == '\n' {
		l.line++
		l.col = 1
	} else {
		l.col++
	}
	return b
}

func (l *gqlLexer) skipIgnored() {
	for l.pos < len(l.src) {
		b := l.src[l.pos]
		switch b {
		case ' ', '\t', '\r', '\n', ',':
			l.advance()
		case 0xEF:
			// UTF-8 BOM
			if l.pos+2 < len(l.src) && l.src[l.pos+1] == 0xBB && l.src[l.pos+2] == 0xBF {
				l.pos += 3
				continue
			}
			return
		case '#':
			for l.pos < len(l.src) && l.src[l.pos] != '\n' && l.src[l.pos] != '\r' {
				l.advance()
			}
		default:
			return
		}
	}
}

func (l *gqlLexer) next() (gqlToken, error) {
	l.skipIgnored()
	if l.pos >= len(l.src) {
		return gqlToken{kind: tokEOF, line: l.line, col: l.col}, nil
	}

	line, col := l.line, l.col
	b := l.src[l.pos]
	switch b {
	case '!':
		l.advance()
		return gqlToken{kind: tokBang, val: "!", line: line, col: col}, nil
	case '$':
		l.advance()
		return gqlToken{kind: tokDollar, val: "$", line: line, col: col}, nil
	case '&':
		l.advance()
		return gqlToken{kind: tokAmp, val: "&", line: line, col: col}, nil
	case '(':
		l.advance()
		return gqlToken{kind: tokLParen, val: "(", line: line, col: col}, nil
	case ')':
		l.advance()
		return gqlToken{kind: tokRParen, val: ")", line: line, col: col}, nil
	case ':':
		l.advance()
		return gqlToken{kind: tokColon, val: ":", line: line, col: col}, nil
	case '=':
		l.advance()
		return gqlToken{kind: tokEquals, val: "=", line: line, col: col}, nil
	case '@':
		l.advance()
		return gqlToken{kind: tokAt, val: "@", line: line, col: col}, nil
	case '[':
		l.advance()
		return gqlToken{kind: tokLBracket, val: "[", line: line, col: col}, nil
	case ']':
		l.advance()
		return gqlToken{kind: tokRBracket, val: "]", line: line, col: col}, nil
	case '{':
		l.advance()
		return gqlToken{kind: tokLBrace, val: "{", line: line, col: col}, nil
	case '|':
		l.advance()
		return gqlToken{kind: tokPipe, val: "|", line: line, col: col}, nil
	case '}':
		l.advance()
		return gqlToken{kind: tokRBrace, val: "}", line: line, col: col}, nil
	case '.':
		if l.pos+2 < len(l.src) && l.src[l.pos+1] == '.' && l.src[l.pos+2] == '.' {
			l.advance()
			l.advance()
			l.advance()
			return gqlToken{kind: tokSpread, val: "...", line: line, col: col}, nil
		}
		return gqlToken{}, l.errorAt(line, col, "unexpected character '.'")
	case '"':
		if l.pos+2 < len(l.src) && l.src[l.pos+1] == '"' && l.src[l.pos+2] == '"' {
			return l.readBlockString(line, col)
		}
		return l.readString(line, col)
	}

	if b == '-' || isDigit(b) {
		return l.readNumber(line, col)
	}
	if isNameStart(b) {
		start := l.pos
		for l.pos < len(l.src) && isNameContinue(l.src[l.pos]) {
			l.advance()
		}
		return gqlToken{kind: tokName, val: l.src[start:l.pos], line: line, col: col}, nil
	}
	return gqlToken{}, l.errorAt(line, col, "unexpected character %q", b)
}

func (l *gqlLexer) readNumber(line, col int) (gqlToken, error) {
	start := l.pos
	isFloat := false

	if l.peek() == '-' {
		l.advance()
	}
	if l.pos >= len(l.src) || !isDigit(l.peek()) {
		return gqlToken{}, l.errorAt(l.line, l.col, "invalid number")
	}
	if l.peek() == '0' {
		l.advance()
		if isDigit(l.peek()) {
			return gqlToken{}, l.errorAt(l.line, l.col, "invalid number, unexpected digit after 0")
		}
	} else {
		for isDigit(l.peek()) {
			l.advance()
		}
	}

	if l.peek() == '.' {
		isFloat = true
		l.advance()
		if !isDigit(l.peek()) {
			return gqlToken{}, l.errorAt(l.line, l.col, "invalid number, expected digit after '.'")
		}
		for isDigit(l.peek()) {
			l.advance()
		}
	}
	if l.peek() == 'e' || l.peek() == 'E' {
		isFloat = true
		l.advance()
		if l.peek() == '+' || l.peek() == '-' {
			l.advance()
		}
		if !isDigit(l.peek()) {
			return gqlToken{}, l.errorAt(l.line, l.col, "invalid number, expected digit in exponent")
		}
		for isDigit(l.peek()) {
			l.advance()
		}
	}
	if isNameStart(l.peek()) || l.peek() == '.' {
		return gqlToken{}, l.errorAt(l.line, l.col, "invalid number, unexpected character %q", l.peek())
	}

	kind := tokInt
	if isFloat {
		kind = tokFloat
	}
	return gqlToken{kind: kind, val: l.src[start:l.pos], line: line, col: col}, nil
}

func (l *gqlLexer) readString(line, col int) (gqlToken, error) {
	l.advance() // opening "
	var sb strings.Builder
	for l.pos < len(l.src) {
		b := l.src[l.pos]
		if b == '"' {
			l.advance()
			return gqlToken{kind: tokString, val: sb.String(), line: line, col: col}, nil
		}
		if b == '\n' || b == '\r' {
			return gqlToken{}, l.errorAt(l.line, l.col, "unterminated string literal")
		}
		if b < 0x20 && b != '\t' {
			return gqlToken{}, l.errorAt(l.line, l.col, "invalid control character in string")
		}
		if b == '\\' {
			l.advance()
			if l.pos >= len(l.src) {
				return gqlToken{}, l.errorAt(l.line, l.col, "unterminated escape sequence")
			}
			esc := l.advance()
			switch esc {
			case '"':
				sb.WriteByte('"')
			case '\\':
				sb.WriteByte('\\')
			case '/':
				sb.WriteByte('/')
			case 'b':
				sb.WriteByte('\b')
			case 'f':
				sb.WriteByte('\f')
			case 'n':
				sb.WriteByte('\n')
			case 'r':
				sb.WriteByte('\r')
			case 't':
				sb.WriteByte('\t')
			case 'u':
				r, err := l.readUnicodeEscape()
				if err != nil {
					return gqlToken{}, err
				}
				sb.WriteRune(r)
			default:
				return gqlToken{}, l.errorAt(l.line, l.col, "invalid escape sequence \\%c", esc)
			}
			continue
		}
		r, size := utf8.DecodeRuneInString(l.src[l.pos:])
		l.pos += size
		l.col++
		sb.WriteRune(r)
	}
	return gqlToken{}, l.errorAt(line, col, "unterminated string literal")
}

func (l *gqlLexer) readUnicodeEscape() (rune, error) {
	if l.pos+4 > len(l.src) {
		return 0, l.errorAt(l.line, l.col, "invalid unicode escape")
	}
	hexStr := l.src[l.pos : l.pos+4]
	v, err := strconv.ParseUint(hexStr, 16, 16)
	if err != nil {
		return 0, l.errorAt(l.line, l.col, "invalid unicode escape \\u%s", hexStr)
	}
	l.pos += 4
	l.col += 4
	r := rune(v)
	if utf16.IsSurrogate(r) && l.pos+6 <= len(l.src) && l.src[l.pos] == '\\' && l.src[l.pos+1] == 'u' {
		lowHex := l.src[l.pos+2 : l.pos+6]
		lowVal, lowErr := strconv.ParseUint(lowHex, 16, 16)
		if lowErr == nil {
			decoded := utf16.DecodeRune(r, rune(lowVal))
			if decoded != utf8.RuneError {
				l.pos += 6
				l.col += 6
				return decoded, nil
			}
		}
	}
	return r, nil
}

func (l *gqlLexer) readBlockString(line, col int) (gqlToken, error) {
	l.advance()
	l.advance()
	l.advance()
	var raw strings.Builder
	for l.pos < len(l.src) {
		if l.src[l.pos] == '\\' && l.pos+3 < len(l.src) &&
			l.src[l.pos+1] == '"' && l.src[l.pos+2] == '"' && l.src[l.pos+3] == '"' {
			l.advance()
			l.advance()
			l.advance()
			l.advance()
			raw.WriteString(`"""`)
			continue
		}
		if l.src[l.pos] == '"' && l.pos+2 < len(l.src) &&
			l.src[l.pos+1] == '"' && l.src[l.pos+2] == '"' {
			l.advance()
			l.advance()
			l.advance()
			return gqlToken{kind: tokString, val: dedentBlockString(raw.String()), line: line, col: col}, nil
		}
		r, size := utf8.DecodeRuneInString(l.src[l.pos:])
		if r == '\n' {
			l.line++
			l.col = 1
		} else {
			l.col++
		}
		l.pos += size
		raw.WriteRune(r)
	}
	return gqlToken{}, l.errorAt(line, col, "unterminated block string")
}

func dedentBlockString(raw string) string {
	norm := strings.ReplaceAll(raw, "\r\n", "\n")
	norm = strings.ReplaceAll(norm, "\r", "\n")
	lines := strings.Split(norm, "\n")

	commonIndent := -1
	for i := 1; i < len(lines); i++ {
		line := lines[i]
		indent := leadingWhitespace(line)
		if indent < len(line) && (commonIndent == -1 || indent < commonIndent) {
			commonIndent = indent
		}
	}
	if commonIndent > 0 {
		for i := 1; i < len(lines); i++ {
			if len(lines[i]) >= commonIndent {
				lines[i] = lines[i][commonIndent:]
			} else {
				lines[i] = ""
			}
		}
	}
	for len(lines) > 0 && strings.Trim(lines[0], " \t") == "" {
		lines = lines[1:]
	}
	for len(lines) > 0 && strings.Trim(lines[len(lines)-1], " \t") == "" {
		lines = lines[:len(lines)-1]
	}
	return strings.Join(lines, "\n")
}

func leadingWhitespace(s string) int {
	for i := 0; i < len(s); i++ {
		if s[i] != ' ' && s[i] != '\t' {
			return i
		}
	}
	return len(s)
}

func isDigit(b byte) bool { return b >= '0' && b <= '9' }

func isNameStart(b byte) bool {
	return b == '_' || (b >= 'a' && b <= 'z') || (b >= 'A' && b <= 'Z')
}

func isNameContinue(b byte) bool {
	return isNameStart(b) || isDigit(b)
}

// AST nodes.

type gqlDocument struct {
	operations []*gqlOperation
	fragments  map[string]*gqlFragmentDef
}

type gqlOperation struct {
	kind         string // "query" or "mutation"
	name         string
	variableDefs []*gqlVariableDef
	directives   []*gqlDirective
	selections   []*gqlSelection
	line         int
	col          int
}

type gqlVariableDef struct {
	name         string
	typ          *gqlTypeRef
	defaultValue *gqlValue
}

type gqlTypeRef struct {
	name    string      // non-empty if named type
	elem    *gqlTypeRef // non-nil if list type
	nonNull bool
}

type gqlDirective struct {
	name string
	args []*gqlArgument
}

type gqlSelection struct {
	field          *gqlField
	fragmentSpread *gqlFragmentSpread
	inlineFragment *gqlInlineFragment
}

type gqlField struct {
	alias      string
	name       string
	args       []*gqlArgument
	directives []*gqlDirective
	selections []*gqlSelection
	line       int
	col        int
}

type gqlFragmentSpread struct {
	name       string
	directives []*gqlDirective
	line       int
	col        int
}

type gqlInlineFragment struct {
	typeCondition string
	directives    []*gqlDirective
	selections    []*gqlSelection
	line          int
	col           int
}

type gqlFragmentDef struct {
	name          string
	typeCondition string
	directives    []*gqlDirective
	selections    []*gqlSelection
	line          int
	col           int
}

type gqlArgument struct {
	name  string
	value *gqlValue
}

type gqlValueKind int

const (
	valInt gqlValueKind = iota
	valFloat
	valString
	valBool
	valNull
	valEnum
	valList
	valObject
	valVariable
)

type gqlObjectField struct {
	name  string
	value *gqlValue
}

type gqlValue struct {
	kind     gqlValueKind
	raw      string
	boolVal  bool
	listVal  []*gqlValue
	objVal   []gqlObjectField
	varName  string
	line     int
	col      int
}

type gqlParser struct {
	lex *gqlLexer
	cur gqlToken
}

func parseGraphQL(src string) (*gqlDocument, error) {
	if len(src) > maxGraphQLQueryBytes {
		return nil, fmt.Errorf("query exceeds maximum size of %d bytes", maxGraphQLQueryBytes)
	}
	p := &gqlParser{lex: newGQLLexer(src)}
	if err := p.advance(); err != nil {
		return nil, err
	}
	doc := &gqlDocument{
		fragments: make(map[string]*gqlFragmentDef),
	}
	if p.cur.kind == tokEOF {
		return nil, fmt.Errorf("query must not be empty")
	}
	for p.cur.kind != tokEOF {
		switch p.cur.kind {
		case tokLBrace:
			op, err := p.parseShortOperation()
			if err != nil {
				return nil, err
			}
			doc.operations = append(doc.operations, op)
		case tokName:
			switch p.cur.val {
			case "query", "mutation":
				op, err := p.parseOperation()
				if err != nil {
					return nil, err
				}
				doc.operations = append(doc.operations, op)
			case "subscription":
				return nil, fmt.Errorf("syntax error (%d:%d): subscriptions are not supported", p.cur.line, p.cur.col)
			case "fragment":
				frag, err := p.parseFragmentDef()
				if err != nil {
					return nil, err
				}
				if _, exists := doc.fragments[frag.name]; exists {
					return nil, fmt.Errorf("syntax error (%d:%d): duplicate fragment %q", frag.line, frag.col, frag.name)
				}
				doc.fragments[frag.name] = frag
			default:
				return nil, fmt.Errorf("syntax error (%d:%d): unexpected keyword %q", p.cur.line, p.cur.col, p.cur.val)
			}
		default:
			return nil, fmt.Errorf("syntax error (%d:%d): unexpected token %q", p.cur.line, p.cur.col, p.cur.val)
		}
	}
	return doc, nil
}

func (p *gqlParser) advance() error {
	tok, err := p.lex.next()
	if err != nil {
		return err
	}
	p.cur = tok
	return nil
}

func (p *gqlParser) expect(kind gqlTokenKind, label string) (gqlToken, error) {
	if p.cur.kind != kind {
		return gqlToken{}, fmt.Errorf("syntax error (%d:%d): expected %s, got %q", p.cur.line, p.cur.col, label, p.cur.val)
	}
	tok := p.cur
	if err := p.advance(); err != nil {
		return gqlToken{}, err
	}
	return tok, nil
}

func (p *gqlParser) parseShortOperation() (*gqlOperation, error) {
	tok := p.cur
	sels, err := p.parseSelectionSet(1)
	if err != nil {
		return nil, err
	}
	return &gqlOperation{
		kind:       "query",
		selections: sels,
		line:       tok.line,
		col:        tok.col,
	}, nil
}

func (p *gqlParser) parseOperation() (*gqlOperation, error) {
	kindTok := p.cur
	if err := p.advance(); err != nil {
		return nil, err
	}
	op := &gqlOperation{
		kind: kindTok.val,
		line: kindTok.line,
		col:  kindTok.col,
	}
	if p.cur.kind == tokName {
		op.name = p.cur.val
		if err := p.advance(); err != nil {
			return nil, err
		}
	}
	if p.cur.kind == tokLParen {
		vdefs, err := p.parseVariableDefs()
		if err != nil {
			return nil, err
		}
		op.variableDefs = vdefs
	}
	dirs, err := p.parseDirectives(1)
	if err != nil {
		return nil, err
	}
	op.directives = dirs
	sels, err := p.parseSelectionSet(1)
	if err != nil {
		return nil, err
	}
	op.selections = sels
	return op, nil
}

func (p *gqlParser) parseVariableDefs() ([]*gqlVariableDef, error) {
	if _, err := p.expect(tokLParen, "'('"); err != nil {
		return nil, err
	}
	var out []*gqlVariableDef
	for p.cur.kind != tokRParen {
		if _, err := p.expect(tokDollar, "'$'"); err != nil {
			return nil, err
		}
		nameTok, err := p.expect(tokName, "variable name")
		if err != nil {
			return nil, err
		}
		if _, err := p.expect(tokColon, "':'"); err != nil {
			return nil, err
		}
		typ, err := p.parseTypeRef(1)
		if err != nil {
			return nil, err
		}
		var defVal *gqlValue
		if p.cur.kind == tokEquals {
			if err := p.advance(); err != nil {
				return nil, err
			}
			defVal, err = p.parseValue(true, 1)
			if err != nil {
				return nil, err
			}
		}
		out = append(out, &gqlVariableDef{
			name:         nameTok.val,
			typ:          typ,
			defaultValue: defVal,
		})
	}
	if _, err := p.expect(tokRParen, "')'"); err != nil {
		return nil, err
	}
	return out, nil
}

func (p *gqlParser) parseTypeRef(depth int) (*gqlTypeRef, error) {
	if depth > maxGraphQLASTDepth {
		return nil, fmt.Errorf("syntax error (%d:%d): type nesting exceeds max depth %d", p.cur.line, p.cur.col, maxGraphQLASTDepth)
	}
	var ref *gqlTypeRef
	if p.cur.kind == tokLBracket {
		if err := p.advance(); err != nil {
			return nil, err
		}
		elem, err := p.parseTypeRef(depth + 1)
		if err != nil {
			return nil, err
		}
		if _, err := p.expect(tokRBracket, "']'"); err != nil {
			return nil, err
		}
		ref = &gqlTypeRef{elem: elem}
	} else {
		nameTok, err := p.expect(tokName, "type name")
		if err != nil {
			return nil, err
		}
		ref = &gqlTypeRef{name: nameTok.val}
	}
	if p.cur.kind == tokBang {
		if err := p.advance(); err != nil {
			return nil, err
		}
		ref.nonNull = true
	}
	return ref, nil
}

func (p *gqlParser) parseFragmentDef() (*gqlFragmentDef, error) {
	tok := p.cur
	if err := p.advance(); err != nil {
		return nil, err
	}
	nameTok, err := p.expect(tokName, "fragment name")
	if err != nil {
		return nil, err
	}
	if nameTok.val == "on" {
		return nil, fmt.Errorf("syntax error (%d:%d): fragment name cannot be 'on'", nameTok.line, nameTok.col)
	}
	onTok, err := p.expect(tokName, "'on'")
	if err != nil {
		return nil, err
	}
	if onTok.val != "on" {
		return nil, fmt.Errorf("syntax error (%d:%d): expected 'on', got %q", onTok.line, onTok.col, onTok.val)
	}
	typeTok, err := p.expect(tokName, "type condition")
	if err != nil {
		return nil, err
	}
	dirs, err := p.parseDirectives(1)
	if err != nil {
		return nil, err
	}
	sels, err := p.parseSelectionSet(1)
	if err != nil {
		return nil, err
	}
	return &gqlFragmentDef{
		name:          nameTok.val,
		typeCondition: typeTok.val,
		directives:    dirs,
		selections:    sels,
		line:          tok.line,
		col:           tok.col,
	}, nil
}

func (p *gqlParser) parseSelectionSet(depth int) ([]*gqlSelection, error) {
	if depth > maxGraphQLASTDepth {
		return nil, fmt.Errorf("syntax error (%d:%d): selection nesting exceeds max depth %d", p.cur.line, p.cur.col, maxGraphQLASTDepth)
	}
	if _, err := p.expect(tokLBrace, "'{'"); err != nil {
		return nil, err
	}
	var sels []*gqlSelection
	for p.cur.kind != tokRBrace {
		if p.cur.kind == tokEOF {
			return nil, fmt.Errorf("syntax error (%d:%d): unexpected EOF in selection set", p.cur.line, p.cur.col)
		}
		if p.cur.kind == tokSpread {
			spreadTok := p.cur
			if err := p.advance(); err != nil {
				return nil, err
			}
			if p.cur.kind == tokName && p.cur.val != "on" {
				nameTok := p.cur
				if err := p.advance(); err != nil {
					return nil, err
				}
				dirs, err := p.parseDirectives(depth)
				if err != nil {
					return nil, err
				}
				sels = append(sels, &gqlSelection{
					fragmentSpread: &gqlFragmentSpread{
						name:       nameTok.val,
						directives: dirs,
						line:       spreadTok.line,
						col:        spreadTok.col,
					},
				})
				continue
			}
			var typeCond string
			if p.cur.kind == tokName && p.cur.val == "on" {
				if err := p.advance(); err != nil {
					return nil, err
				}
				typeTok, err := p.expect(tokName, "type condition")
				if err != nil {
					return nil, err
				}
				typeCond = typeTok.val
			}
			dirs, err := p.parseDirectives(depth)
			if err != nil {
				return nil, err
			}
			subSels, err := p.parseSelectionSet(depth + 1)
			if err != nil {
				return nil, err
			}
			sels = append(sels, &gqlSelection{
				inlineFragment: &gqlInlineFragment{
					typeCondition: typeCond,
					directives:    dirs,
					selections:    subSels,
					line:          spreadTok.line,
					col:           spreadTok.col,
				},
			})
			continue
		}

		field, err := p.parseField(depth)
		if err != nil {
			return nil, err
		}
		sels = append(sels, &gqlSelection{field: field})
	}
	if _, err := p.expect(tokRBrace, "'}'"); err != nil {
		return nil, err
	}
	if len(sels) == 0 {
		return nil, fmt.Errorf("syntax error (%d:%d): selection set must not be empty", p.cur.line, p.cur.col)
	}
	return sels, nil
}

func (p *gqlParser) parseField(depth int) (*gqlField, error) {
	firstTok, err := p.expect(tokName, "field name")
	if err != nil {
		return nil, err
	}
	field := &gqlField{
		name: firstTok.val,
		line: firstTok.line,
		col:  firstTok.col,
	}
	if p.cur.kind == tokColon {
		if err := p.advance(); err != nil {
			return nil, err
		}
		nameTok, err := p.expect(tokName, "field name after alias")
		if err != nil {
			return nil, err
		}
		field.alias = firstTok.val
		field.name = nameTok.val
	}
	if p.cur.kind == tokLParen {
		args, err := p.parseArguments(depth)
		if err != nil {
			return nil, err
		}
		field.args = args
	}
	dirs, err := p.parseDirectives(depth)
	if err != nil {
		return nil, err
	}
	field.directives = dirs
	if p.cur.kind == tokLBrace {
		sub, err := p.parseSelectionSet(depth + 1)
		if err != nil {
			return nil, err
		}
		field.selections = sub
	}
	return field, nil
}

func (p *gqlParser) parseDirectives(depth int) ([]*gqlDirective, error) {
	var dirs []*gqlDirective
	for p.cur.kind == tokAt {
		if err := p.advance(); err != nil {
			return nil, err
		}
		nameTok, err := p.expect(tokName, "directive name")
		if err != nil {
			return nil, err
		}
		var args []*gqlArgument
		if p.cur.kind == tokLParen {
			args, err = p.parseArguments(depth)
			if err != nil {
				return nil, err
			}
		}
		dirs = append(dirs, &gqlDirective{name: nameTok.val, args: args})
	}
	return dirs, nil
}

func (p *gqlParser) parseArguments(depth int) ([]*gqlArgument, error) {
	if _, err := p.expect(tokLParen, "'('"); err != nil {
		return nil, err
	}
	var args []*gqlArgument
	for p.cur.kind != tokRParen {
		if p.cur.kind == tokEOF {
			return nil, fmt.Errorf("syntax error (%d:%d): unexpected EOF in arguments", p.cur.line, p.cur.col)
		}
		nameTok, err := p.expect(tokName, "argument name")
		if err != nil {
			return nil, err
		}
		if _, err := p.expect(tokColon, "':'"); err != nil {
			return nil, err
		}
		val, err := p.parseValue(false, depth)
		if err != nil {
			return nil, err
		}
		args = append(args, &gqlArgument{name: nameTok.val, value: val})
	}
	if _, err := p.expect(tokRParen, "')'"); err != nil {
		return nil, err
	}
	return args, nil
}

func (p *gqlParser) parseValue(isConst bool, depth int) (*gqlValue, error) {
	if depth > maxGraphQLASTDepth {
		return nil, fmt.Errorf("syntax error (%d:%d): value nesting exceeds max depth %d", p.cur.line, p.cur.col, maxGraphQLASTDepth)
	}
	tok := p.cur
	switch tok.kind {
	case tokInt:
		if err := p.advance(); err != nil {
			return nil, err
		}
		return &gqlValue{kind: valInt, raw: tok.val, line: tok.line, col: tok.col}, nil
	case tokFloat:
		if err := p.advance(); err != nil {
			return nil, err
		}
		return &gqlValue{kind: valFloat, raw: tok.val, line: tok.line, col: tok.col}, nil
	case tokString:
		if err := p.advance(); err != nil {
			return nil, err
		}
		return &gqlValue{kind: valString, raw: tok.val, line: tok.line, col: tok.col}, nil
	case tokName:
		if err := p.advance(); err != nil {
			return nil, err
		}
		switch tok.val {
		case "true":
			return &gqlValue{kind: valBool, raw: "true", boolVal: true, line: tok.line, col: tok.col}, nil
		case "false":
			return &gqlValue{kind: valBool, raw: "false", boolVal: false, line: tok.line, col: tok.col}, nil
		case "null":
			return &gqlValue{kind: valNull, raw: "null", line: tok.line, col: tok.col}, nil
		default:
			return &gqlValue{kind: valEnum, raw: tok.val, line: tok.line, col: tok.col}, nil
		}
	case tokDollar:
		if isConst {
			return nil, fmt.Errorf("syntax error (%d:%d): variable not allowed in constant value", tok.line, tok.col)
		}
		if err := p.advance(); err != nil {
			return nil, err
		}
		nameTok, err := p.expect(tokName, "variable name")
		if err != nil {
			return nil, err
		}
		return &gqlValue{kind: valVariable, varName: nameTok.val, line: tok.line, col: tok.col}, nil
	case tokLBracket:
		if err := p.advance(); err != nil {
			return nil, err
		}
		var list []*gqlValue
		for p.cur.kind != tokRBracket {
			if p.cur.kind == tokEOF {
				return nil, fmt.Errorf("syntax error (%d:%d): unexpected EOF in list", p.cur.line, p.cur.col)
			}
			item, err := p.parseValue(isConst, depth+1)
			if err != nil {
				return nil, err
			}
			list = append(list, item)
		}
		if _, err := p.expect(tokRBracket, "']'"); err != nil {
			return nil, err
		}
		return &gqlValue{kind: valList, listVal: list, line: tok.line, col: tok.col}, nil
	case tokLBrace:
		if err := p.advance(); err != nil {
			return nil, err
		}
		var fields []gqlObjectField
		for p.cur.kind != tokRBrace {
			if p.cur.kind == tokEOF {
				return nil, fmt.Errorf("syntax error (%d:%d): unexpected EOF in input object", p.cur.line, p.cur.col)
			}
			nameTok, err := p.expect(tokName, "object field name")
			if err != nil {
				return nil, err
			}
			if _, err := p.expect(tokColon, "':'"); err != nil {
				return nil, err
			}
			val, err := p.parseValue(isConst, depth+1)
			if err != nil {
				return nil, err
			}
			fields = append(fields, gqlObjectField{name: nameTok.val, value: val})
		}
		if _, err := p.expect(tokRBrace, "'}'"); err != nil {
			return nil, err
		}
		return &gqlValue{kind: valObject, objVal: fields, line: tok.line, col: tok.col}, nil
	default:
		return nil, fmt.Errorf("syntax error (%d:%d): expected value, got %q", tok.line, tok.col, tok.val)
	}
}
